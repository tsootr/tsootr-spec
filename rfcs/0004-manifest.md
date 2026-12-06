# RFC 0004 — `tsootr.toml` manifest

Status: Draft · Spec v0 · JSON Schema: [`schemas/tsootr-toml.schema.json`](../schemas/tsootr-toml.schema.json)

## Purpose
`tsootr.toml` is the contract between an app and anything that runs it: the `tsootr` CLI, Tsootr Cloud, or a self-hosted runner. It says **what** the app needs, never **how** to provision it.

## Example
```toml
[app]
name = "acme-shop"              # [a-z][a-z0-9-]{1,38}
kit = "ts"                      # ts | rust | python | go | cpp
spec = "0"                      # spec MAJOR the app targets
region = "af-south"             # data residency; the platform enforces it

[build]                         # optional; each kit has defaults
command = "bun run build"

[processes.web]
command = "tsootr serve"
port = 3000
health = "/_health"
scale = { min = 1, max = 4 }

[processes.worker]
command = "tsootr queue:work --queue=default,mail"
scale = { min = 0, max = 3 }    # min 0 = scale to zero when idle

[processes.scheduler]
command = "tsootr schedule:run"  # the platform runs exactly one instance

[addons.postgres]
plan = "starter"
extensions = ["pgvector"]

[addons.storage]
buckets = ["uploads"]

[deploy]
release = "tsootr db:migrate --force"   # runs once per deploy, before the new processes start

[env]                            # non-secret defaults only
INVOICES_DUE_DAYS = "30"
```

## Normative rules
1. `app.name`, `app.kit` and at least one `processes.*` entry are required.
2. `processes.<name>.command` MUST be a `tsootr` verb (RFC 0009) or an executable path.
3. A process with `port` MUST answer `GET <health>` with `200` within its start timeout (default 60 s).
4. The `scheduler` process MUST run as a single instance. The platform guarantees this, and the kit also takes a Postgres advisory lock (RFC 0006 §6).
5. `addons.postgres` makes `DATABASE_URL` available, and `addons.storage` makes the `S3_*` variables available (RFC 0003).
6. `[env]` MUST NOT contain secrets. Tools SHOULD warn on keys matching `*_KEY`, `*_SECRET`, `*_TOKEN` or `*_PASSWORD`.
7. Unknown top-level tables are an error. Unknown keys inside a known table are a warning, so the format can grow.
8. Regions are logical names (`af-south`, `af-west`, `af-east`, `ap-southeast`, `ap-south`, `local`). The platform maps them to physical locations.

## Conformance
`manifest.validate`: `tsootr doctor --json` validates the reference app's manifest against the JSON Schema and reports the processes it found.
