# Conformance suite (v0)

A kit is *Tsootr-compatible* for spec 0 when this suite passes against it. The suite drives the kit from outside
only: its CLI, its HTTP server, its worker and the database. So the same tests run against every kit.

```bash
# needs Bun and a PostgreSQL server where the suite may create and drop databases
DATABASE_URL=postgres://user:pass@localhost:5432/postgres bun conformance/run.ts path/to/kit.json
bun conformance/run.ts path/to/kit.json -t queue.       # some tests only
```

Each test is named by its conformance id from the RFCs (`queue.retry`, `migrations.lock`…). Each suite file gets its
own fresh databases and drops them at the end.

## What a kit provides

### `kit.json`
```json
{ "kit": "ts", "app": "app", "cli": ["bun", "--no-env-file", "../packages/cli/src/bin.ts"] }
```
- `kit`: the kit's `app.kit` (RFC 0004).
- `app`: the reference app's folder.
- `cli`: the command that runs the kit's CLI, before the verb. It runs in the app's folder.

Paths starting with `./` or `../` are relative to `kit.json`. The CLI is called with a clean environment:
`TSOOTR_ENV=test`, `TSOOTR_APP_KEY`, `LOG_FORMAT=json` and, per test, `DATABASE_URL`, `PORT` and `CONFORMANCE_VALUE`.

### The reference app
An app named `conformance` (RFC 0002 layout), with one module `conformance` whose roles include routes, jobs and
migrations.

**`tsootr.toml`**: `[app] name = "conformance"`, and exactly these processes:

| process | command |
|---|---|
| `web` | `tsootr serve` (with `health = "/_health"`) |
| `worker` | `tsootr queue:work --queue=default,x` |

**Environment** (RFC 0003): `DATABASE_URL` is required, and `CONFORMANCE_VALUE` defaults to `unset`. Two env files
sit next to the manifest: `.env` with `CONFORMANCE_VALUE=dotenv` and `.env.test` with `CONFORMANCE_VALUE=dotenv-test`.

**Migrations**: none of its own. The suite copies [`migrations/`](migrations/) into
`modules/conformance/migrations/` on every run (git-ignore that folder). They create `conformance_runs`, which the
jobs write to.

**Jobs** (RFC 0006). Each one inserts `(run_id, job, attempt)` into `conformance_runs` on every attempt, first:

| name | payload | settings | behaviour |
|---|---|---|---|
| `conformance.echo` | `{run_id}` | defaults | succeeds |
| `conformance.flaky` | `{run_id, fail_times}` | `max_attempts` 5, backoff fixed 500 ms | fails while `attempt <= fail_times` |
| `conformance.broken` | `{run_id}` | `max_attempts` 2, backoff fixed 0 | always fails, with the message `conformance.broken always fails` |

**Endpoints**:

| endpoint | answer |
|---|---|
| `GET /_conformance/config` | `{"value": <CONFORMANCE_VALUE as configured>}` |
| `GET /_conformance/boot-order` | `{"providers": [{"name", "depends_on": [names]}]}`, in boot order |
| `GET /_conformance/missing-binding` | resolves `conformance.service`, which needs `conformance.missing`, which is bound nowhere. The 500 response or the log names both keys |
| `GET /_conformance/slow?ms=N` | `{"done": true}` after N ms |
| `POST /_conformance/dispatch` | body `{name, payload, queue?, unique_key?, rollback?}`; dispatches by name, with the registered job's settings. With `rollback: true`, it dispatches inside a transaction that then rolls back. Answers `202 {"id": <job id or null>}` |

These endpoints exist only in the reference app, never in a real one.

## Coverage

| RFC | tests |
|---|---|
| 0001 lifecycle | `lifecycle.boot_order`, `lifecycle.missing_binding`, `lifecycle.shutdown_drain` |
| 0002 layout | `layout.check` |
| 0003 config | `config.precedence`, `config.fail_fast` |
| 0004 manifest | `manifest.validate` |
| 0005 migrations | `migrations.apply`, `migrations.lock`, `migrations.changed`, `migrations.cross_kit` |
| 0006 queue | `queue.roundtrip`, `queue.retry`, `queue.failed`, `queue.after_commit`, `queue.unique`, `queue.cross_kit` |
| 0009 CLI | `cli.contract` (doctor and db:status shapes, exit codes) |

The `cross_kit` tests need no second kit: the suite plays kit A. It applies migrations and writes job envelopes from
the RFCs alone, then checks that the kit under test reads them. Once two kits pass, they interoperate through the
database.
