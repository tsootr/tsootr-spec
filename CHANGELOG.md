# Changelog

Changes to the spec, newest first. Every kit declares the spec version it targets (README.md, Versioning).

## 0 (draft)
- RFC 0012 §5: page data may carry the app's `timezone`, so islands show instants as the server rendered them.
- RFC 0012 (views & islands): island markup, props, page data, asset manifest, requests from islands. RFC 0002 gets
  the `views/` and `components/` roles and the `ui/` folder; RFC 0009 gets `build` and `make:view|component`.
- Conformance suite v0 (`conformance/`): runs the RFC 0001–0006 and 0009 conformance points against a kit.
- RFC 0001: `lifecycle.boot_order` reads `/_conformance/boot-order` instead of the logs.
- RFC 0005 §5: wait for the migration lock by polling `pg_try_advisory_lock`. A blocking wait deadlocks with
  `CREATE INDEX CONCURRENTLY`, undetected by Postgres.
- RFC 0009 §6: the `db:status --json` shape, with `schemas/db-status.schema.json`. Added `schemas/doctor.schema.json`
  for §5.
