# Changelog

Changes to the spec, newest first. Every kit declares the spec version it targets (README.md, Versioning).

## 0 (draft)
- RFC 0003 §3: `alibaba` (Alibaba Cloud DirectMail) among the `MAIL_TRANSPORT` names.
- RFC 0003 §3: `emergency`, the most serious log level (the app cannot work), after `error`.
- RFC 0003 §5: log destinations over the network (Discord, Slack, SMS, your own): redacted, never blocking or
  throwing, batched and rate-limited, `error` by default, flushed on shutdown.
- RFC 0003 §4: each config namespace lives in its own file, listed by the config entry point; kits MUST NOT
  discover config files.
- RFC 0012 §8: the static build (`tsootr build --static`): which pages, where they go, and how broken links fail it.
- RFC 0012 §5: page data may carry the app's `timezone`, so islands show instants as the server rendered them.
- RFC 0012 (views & islands): island markup, props, page data, asset manifest, requests from islands. RFC 0002 gets
  the `views/` and `components/` roles and the `ui/` folder; RFC 0009 gets `build` and `make:view|component`.
- Conformance suite v0 (`conformance/`): runs the RFC 0001–0006 and 0009 conformance points against a kit.
- RFC 0001: `lifecycle.boot_order` reads `/_conformance/boot-order` instead of the logs.
- RFC 0005 §5: wait for the migration lock by polling `pg_try_advisory_lock`. A blocking wait deadlocks with
  `CREATE INDEX CONCURRENTLY`, undetected by Postgres.
- RFC 0009 §6: the `db:status --json` shape, with `schemas/db-status.schema.json`. Added `schemas/doctor.schema.json`
  for §5.
