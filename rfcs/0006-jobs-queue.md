# RFC 0006 — Job envelope & queue tables

Status: Draft · Spec v0 · JSON Schema: [`schemas/job-envelope.schema.json`](../schemas/job-envelope.schema.json)

## 1. Goals
- Background jobs run on **Postgres** by default, so no extra infrastructure is needed (ADR-0002).
- **Any kit can enqueue a job that any other kit processes.** For example, a TS web app hands embeddings to a Python worker.
- At-least-once delivery. Jobs MUST be written to be idempotent.

## 2. Envelope (normative)
```json
{
  "spec": "tsootr.job/1",
  "id": "01JF8ZQ3T6Y5V1X2N9K4M7P0RS",
  "name": "invoices.send",
  "queue": "default",
  "payload": { "invoice_id": 42 },
  "attempt": 1,
  "max_attempts": 5,
  "backoff": { "strategy": "exponential", "base_ms": 1000, "max_ms": 3600000 },
  "timeout_ms": 60000,
  "available_at": "2026-12-06T10:00:00.000Z",
  "created_at": "2026-12-06T09:59:58.120Z",
  "unique_key": null,
  "meta": { "traceparent": "00-…-…-01", "tenant": "acme", "locale": "fr", "origin": "ts" }
}
```
- `name` is a stable, language-neutral identifier, `<module>.<verb_noun>` in snake_case. It is **never** a class name.
- `payload` is JSON. Kits SHOULD publish a JSON Schema for each job name (RFC 0002 `schemas`).
- `id` is a ULID, `max_attempts` is at least 1, and timestamps are RFC 3339 UTC.
- Unknown fields MUST be preserved and ignored, so the format can grow.

## 3. Tables (normative)
```sql
CREATE TABLE tsootr_jobs (
  id            text PRIMARY KEY,
  queue         text NOT NULL,
  name          text NOT NULL,
  envelope      jsonb NOT NULL,
  attempt       integer NOT NULL DEFAULT 0,
  available_at  timestamptz NOT NULL DEFAULT now(),
  reserved_at   timestamptz,
  reserved_by   text,
  unique_key    text UNIQUE,
  last_error    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tsootr_jobs_claim ON tsootr_jobs (queue, available_at) WHERE reserved_at IS NULL;

CREATE TABLE tsootr_failed_jobs (
  id         text PRIMARY KEY,
  queue      text NOT NULL,
  name       text NOT NULL,
  envelope   jsonb NOT NULL,
  error      text NOT NULL,
  failed_at  timestamptz NOT NULL DEFAULT now()
);
```
These tables ship as a migration in each kit's queue package, with id `00000000_000001_tsootr_queue`. Every kit uses the same id, so it is applied only once.

## 4. Enqueue
- `INSERT` the row. If `unique_key` is set and already present, the insert is a no-op (`ON CONFLICT (unique_key) DO NOTHING`).
- **After commit.** When a database transaction is open in the current Context, the insert SHOULD join it, so the job exists only if the transaction commits. Kits MUST offer an explicit "dispatch now" option outside the transaction.
- After inserting, send `NOTIFY tsootr_jobs, '<queue>'` to wake idle workers.

## 5. Claim, run, settle (normative)
```sql
-- claim (one job)
UPDATE tsootr_jobs SET reserved_at = now(), reserved_by = $worker, attempt = attempt + 1
WHERE id = (
  SELECT id FROM tsootr_jobs
  WHERE queue = ANY($queues) AND reserved_at IS NULL AND available_at <= now()
  ORDER BY available_at, id
  FOR UPDATE SKIP LOCKED
  LIMIT 1
) RETURNING *;
```
- **Success:** `DELETE` the row.
- **Failure with attempts remaining:** clear `reserved_at` and `reserved_by`, set `last_error`, and set `available_at = now() + delay`, where `delay = min(base_ms * 2^(attempt-1), max_ms)` with ±20% jitter. (`strategy = "fixed"` uses `base_ms` every time.)
- **Failure with no attempts left**, or an unknown `name`: move the row to `tsootr_failed_jobs` in one transaction.
- **Stale reservations:** a worker MUST release jobs whose `reserved_at < now() - timeout_ms - 30s`. These are treated as a failed attempt, which covers crashed workers.
- **Workers ignore names they don't handle.** A worker only claims from the queues it was started with (`--queue`). Routing between kits is done by queue: a Python worker listens on `ai`, for example.
- Polling: workers SHOULD `LISTEN tsootr_jobs` where their driver supports it, and MUST poll at least every 5 s. (The TS kit polls every second: Bun.sql cannot LISTEN yet. Dispatchers always NOTIFY.)

## 6. Scheduler
`schedule:run` takes `pg_try_advisory_lock(hashtextextended('tsootr:scheduler', 0))`. Only the holder fires tasks. A scheduled task usually enqueues a job, so its work runs on the workers.

## 7. Telemetry
The worker continues the trace from `meta.traceparent` (RFC 0010) and records `job.name`, `job.queue`, `job.attempt` and `job.outcome`.

## Conformance
- `queue.roundtrip`: enqueue through `/_conformance/dispatch` and assert that the reference job ran exactly once.
- `queue.retry`: a job that fails twice, then succeeds, runs 3 times with increasing `available_at`.
- `queue.failed`: a job that always fails ends up in `tsootr_failed_jobs` after `max_attempts`.
- `queue.after_commit`: dispatch inside a transaction that rolls back, and no job is created.
- `queue.unique`: two dispatches with the same `unique_key` create one row.
- `queue.cross_kit`: kit A enqueues `conformance.echo` on queue `x`, kit B's worker processes it. An envelope field B does not know is kept, and a job name B does not have goes to `tsootr_failed_jobs`.
