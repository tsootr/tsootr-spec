# RFC 0005 — Migrations

Status: Draft · Spec v0

## 1. Files (normative)
- Location: `modules/<module>/migrations/`.
- Name: `YYYYMMDD_HHMMSS_<slug>.sql` (UTC), where the slug matches `[a-z0-9_]+`. Example: `20261206_120000_create_invoices.sql`. The **id** is the file name without `.sql`.
- Content:
```sql
-- tsootr:up
CREATE TABLE invoices (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number     text NOT NULL UNIQUE,
  total      bigint NOT NULL,          -- minor units (RFC 0011)
  currency   char(3) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- tsootr:down
DROP TABLE invoices;
```
- Markers are namespaced so ordinary SQL comments are never mistaken for them. `-- tsootr:up` is required. `-- tsootr:down` is optional. Without it, the migration cannot be rolled back, and the CLI says so.
- `-- tsootr:no-transaction` (on its own line, before `up`) runs the file outside a transaction. This is needed for `CREATE INDEX CONCURRENTLY`.
- Files are **SQL only**. Kits MAY *generate* them from table definitions (a differ), but the `.sql` file in the repository is the source of truth. That lets services in different kits share one database.

## 2. Ordering
All migrations from all modules run in ascending **id** order (timestamp first, then slug). Two files with the same id is an error.

## 3. Bookkeeping tables (normative)
```sql
CREATE TABLE IF NOT EXISTS tsootr_migrations (
  id          text PRIMARY KEY,           -- file name without .sql
  module      text NOT NULL,
  checksum    text NOT NULL,              -- sha256 hex of the up section, normalized (§4)
  batch       integer NOT NULL,
  applied_at  timestamptz NOT NULL DEFAULT now(),
  duration_ms integer NOT NULL
);
```

## 4. Checksums
`checksum = sha256(up_section)` in lowercase hex, where `up_section` is the text between `-- tsootr:up` and `-- tsootr:down` (or end of file). Before hashing, line endings are normalized to `\n`, trailing whitespace is trimmed from each line, and leading and trailing blank lines are removed.
If an applied migration's checksum changes, `db:migrate` MUST stop with an error, unless `--allow-changed` is given (which only updates the stored checksum).

## 5. Concurrency
`db:migrate` MUST hold the session advisory lock `pg_advisory_lock(hashtextextended('tsootr:migrations', 0))` for the whole run, so deploys that race don't migrate twice. The key is computed by Postgres, so every kit gets the same lock without hard-coding a number.

## 6. Batches and rollback
Each `db:migrate` run that applies at least one file gets `batch = max(batch) + 1`. `db:rollback` runs the `down` sections of the last batch in reverse id order. `db:rollback --step=N` undoes the last N migrations (by id) instead. `db:fresh` (development and test only) drops the `public` schema and migrates from scratch.

## 7. Production safety
In production (`TSOOTR_ENV=production`), `db:migrate` requires `--force`. The `[deploy].release` step passes it (RFC 0004).

## Conformance
- `migrations.apply`: run the reference migrations, then assert the tables, the checksums and that all rows share one batch.
- `migrations.lock`: start two `db:migrate` runs at once. Each file is applied exactly once.
- `migrations.changed`: edit an applied file, then `db:migrate` exits non-zero and names the file.
- `migrations.cross_kit`: migrations applied by kit A are reported as applied by kit B's `db:status`.
