# RFC 0003 — Configuration & environment

Status: Draft · Spec v0

## 1. Principles
- Configuration is **typed and validated at startup** (RFC 0001 `created`). A missing or invalid value fails fast, and the error lists every problem at once.
- Code reads configuration through the `Config` service, never from the environment directly (outside `config/`).
- Secrets come only from the environment. They are never written in `tsootr.toml` or committed files.

## 2. Load order (normative)
Later sources override earlier ones:
1. Defaults declared in `config/*`
2. `.env`
3. `.env.<TSOOTR_ENV>` (e.g. `.env.test`)
4. Process environment

`.env` files are **ignored** when `TSOOTR_ENV=production`, so production relies on the platform's environment alone.

## 3. Standard variables (normative)
Every kit MUST understand these variables with these exact names:

| Variable | Default | Meaning |
|---|---|---|
| `TSOOTR_ENV` | `development` | `development` \| `test` \| `production` |
| `TSOOTR_APP_NAME` | from `tsootr.toml` | App name |
| `TSOOTR_APP_KEY` | — (required in production) | 32-byte key, base64. Used for encryption and signing |
| `TSOOTR_APP_PREVIOUS_KEYS` | — | Comma-separated older keys, still accepted for decryption and signature checks during key rotation |
| `TSOOTR_APP_URL` | `http://localhost:${PORT}` | Public base URL |
| `TSOOTR_REGION` | `local` | Region the app runs in (set by the platform) |
| `TSOOTR_PROCESS` | — | The process name from `tsootr.toml` (`web`, `worker`, …), set by `tsootr dev` and the platform. Logs and telemetry carry it |
| `TSOOTR_SHUTDOWN_GRACE` | `25` | Seconds (RFC 0001 §5) |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | HTTP bind address |
| `DATABASE_URL` | — | Postgres connection URL |
| `DATABASE_POOL_MAX` | `10` | Max connections per process |
| `LOG_LEVEL` | `info` (`debug` in development) | `trace` \| `debug` \| `info` \| `warn` \| `error` \| `emergency` (the app cannot work; OpenTelemetry's FATAL) |
| `LOG_FORMAT` | `pretty` in development, `json` otherwise | `pretty` \| `json` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | — | Enables telemetry export (standard OTel variable) |
| `OTEL_SERVICE_NAME` | app name | Standard OTel variable |
| `REDIS_URL` | — | Only for the optional Redis drivers |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | — | Object storage |
| `MAIL_FROM` | — | Default sender address |
| `MAIL_TRANSPORT` | `log` | `smtp` \| `resend` \| `postmark` \| `brevo` \| `alibaba` (Alibaba Cloud DirectMail) \| `log` (kits MAY support more) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | —, `587` | For `MAIL_TRANSPORT=smtp` (Mailpit locally: `localhost`, `1025`) |

App-specific variables SHOULD use a module prefix, such as `INVOICES_DUE_DAYS`.

## 4. Config keys
Config is namespaced by file: `app.*`, `database.*`, `queue.*`, `cache.*`, `mail.*`, `storage.*`, `log.*`. Each namespace is a lowercase single word, the same in every kit.

Each namespace lives in its own file, `config/<namespace>` (RFC 0002). The config entry point (`config/index` or the
language's equivalent) lists those files explicitly; kits MUST NOT discover config files. Adding a namespace is
one new file and one line in the entry point.

Key casing depends on where the key lives (normative):

| Where | Casing | Example |
|---|---|---|
| Environment variables | `UPPER_SNAKE_CASE` | `DATABASE_POOL_MAX` |
| `tsootr.toml` (RFC 0004) and other files read by tools | `snake_case` | today's keys are single words (`region`, `scale`); new multi-word keys use `snake_case` |
| Wire formats (the job envelope of RFC 0006, the error body, …) | as their RFC defines them: `snake_case` | `max_attempts` |
| Config written in code (`config/*`) | the language's own convention | TS `auth.otp.maxAttempts`; Rust and Python `auth.otp.max_attempts`; Go `Auth.Otp.MaxAttempts` with a `toml:"max_attempts"` tag |

Code config follows its language so that each kit reads natively and its linters stay on. Everything that crosses a language or tool boundary stays `snake_case`, so it is identical in every kit.

- Docs and error messages that name a config key SHOULD name the environment variable when there is one (`DATABASE_POOL_MAX`), since that is the same everywhere.
- A kit MUST NOT accept both casings for the same code config key. Silent aliasing makes keys hard to search for and hides typos.

> Amended (spec v0): this section first required `snake_case` code config in every kit, TS included. It was changed because camelCase is idiomatic in TS and its linters, and the shared surfaces (environment, `tsootr.toml`, wire formats) already keep a single spelling across kits.

## 5. Log destinations (normative)
`log.*` lists where log entries go. Besides local ones (stdout, stderr, files), a kit MAY send entries over the
network, to alert people: a chat, SMS, an HTTP API. A remote destination:
- receives entries redacted like every other destination (the same keys are hidden);
- MUST NOT block the code that logs, nor throw into it: sending happens in the background, and a failure is reported
  on stderr, never through the logger itself, which would send it again;
- MUST NOT receive what is logged while it sends (a sink that logs its own failure never feeds itself);
- batches entries, rate-limits its sends, and bounds what waits. Entries left out are counted, and the next message
  says how many;
- defaults to level `error`;
- is flushed on graceful shutdown (RFC 0001 §5), within its rate limit.

The destinations `discord` and `slack` (an incoming-webhook URL, from the environment) have these names in every kit
that offers them.

## Conformance
- `config.fail_fast`: start the reference app with `DATABASE_URL` unset in production. The process exits non-zero, and stderr names `DATABASE_URL`.
- `config.precedence`: the process environment overrides `.env.test`, which overrides `.env`. Checked via `/_conformance/config`.
