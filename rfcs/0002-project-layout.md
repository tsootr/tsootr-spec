# RFC 0002 — Project layout

Status: Draft · Spec v0

## Normative layout
```
<app>/
├── tsootr.toml                 # RFC 0004
├── config/                     # one file per concern: app, database, queue, mail, ...
├── modules/
│   └── <module>/               # kebab-case or snake_case per language convention
│       ├── routes.*            # route table (if the module has HTTP)
│       ├── handlers.*          # or handlers/ for many
│       ├── schemas.*           # validation / contracts
│       ├── tables.*            # table definitions
│       ├── jobs.*              # background jobs
│       ├── events.*            # events + listeners
│       ├── commands.*          # console commands
│       ├── schedule.*          # scheduled tasks
│       ├── migrations/         # RFC 0005 .sql files
│       ├── seeders.*           # development / demo data (db:seed)
│       ├── factories.*         # test data builders
│       ├── views/              # pages, rendered on the server (RFC 0012)
│       ├── components/         # .vue components: static, or islands where used with hydrate (RFC 0012)
│       └── tests/
├── providers/                  # app-level providers
├── ui/                         # app-wide UI: layouts/, components/, errors/, styles/, client.ts (RFC 0012)
├── lang/<locale>.json          # translations (RFC 0011)
├── public/                     # static files served as-is
├── storage/                    # local disk (git-ignored)
├── tests/                      # cross-module tests
└── main.<ext>                  # builds the App; the CLI selects the kernel
```

### Rules
1. Each file name above is a **role**. A role MAY be a single file (`jobs.ts`) or a folder (`jobs/`), never both.
2. A module MUST NOT import another module's internals. It uses the other module's exported public surface (`index.*`, `mod.rs`, `__init__.py`, the Go package) or communicates through events and jobs.
3. Migrations are discovered from `modules/*/migrations/` and run in global timestamp order (RFC 0005).
4. Discovery is **explicit**. `main.*` (or `modules/index.*`) lists the modules. There is no filesystem auto-loading at runtime. Generators keep that list up to date. Development tooling (generators, the schema differ, `db:seed`) MAY scan `modules/*/<role>` because it doesn't run in production.
5. A kit MAY add roles that fit its idioms, such as `repositories` in TS. Shared roles keep the names above.
6. `ui` is not a module name: it is reserved for the app-wide UI folder (RFC 0012 §2).

## Per-language file names
| Role | TS | Rust | Python | Go |
|---|---|---|---|---|
| module public surface | `index.ts` | `mod.rs` | `__init__.py` | package `<module>` |
| entry | `main.ts` | `src/main.rs` (modules live under `src/modules`) | `main.py` | `main.go` (`cmd/app` allowed) |
| tests | `*.test.ts` | `#[cfg(test)]` and `tests/` | `test_*.py` | `*_test.go` |

Rust note: Cargo requires `src/`, so a Rust app uses `src/modules/…`, `src/config/…` and `src/providers/…`. Everything else (`tsootr.toml`, `migrations` inside modules, `lang/`, `public/`) is the same.

## Conformance
`layout.check`: `tsootr doctor --json` (RFC 0009) reports the modules and roles it found for the reference app, and the result matches the expected list.
