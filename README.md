# Tsootr Spec

The language-neutral contract shared by every **Tsootr Kit** (TS, Rust, Python, Go, C++).
A kit is *Tsootr-compatible* for a spec version when it passes that version's conformance suite.

Philosophy: [The Tsootr Way](../docs/framework/00-the-tsootr-way.md).

## Status: v0 (draft)

| RFC | Title | Status |
|---|---|---|
| [0001](rfcs/0001-lifecycle.md) | Lifecycle: App, Provider, Kernel, Context | Draft |
| [0002](rfcs/0002-project-layout.md) | Project layout | Draft |
| [0003](rfcs/0003-config-env.md) | Configuration & environment | Draft |
| [0004](rfcs/0004-manifest.md) | `tsootr.toml` manifest | Draft |
| [0005](rfcs/0005-migrations.md) | Migrations | Draft |
| [0006](rfcs/0006-jobs-queue.md) | Job envelope & queue tables | Draft |
| 0007 | Events & outbox | Planned |
| 0008 | Errors (codes, problem+json, log fields) | Planned |
| [0009](rfcs/0009-cli.md) | CLI verbs | Draft |
| 0010 | Telemetry names | Planned |
| 0011 | Money & i18n | Planned |
| [0012](rfcs/0012-views-islands.md) | Views & islands | Draft |

Machine-readable schemas: [`schemas/`](schemas/). Conformance suite: [`conformance/`](conformance/README.md). Changes: [`CHANGELOG.md`](CHANGELOG.md).

## Conventions
- The key words MUST, SHOULD and MAY are used as in RFC 2119.
- **Normative** sections are binding for kits. **Notes** and **per-language** sections are guidance only.
- Changing an RFC: open a PR that edits the RFC, adds a changelog line and adds or adjusts conformance tests.
- Versioning: the spec uses `MAJOR.MINOR`. A MINOR version adds things; a MAJOR version breaks things. Every kit declares the spec version it targets.
