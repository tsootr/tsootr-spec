# RFC 0001 — Lifecycle: App, Provider, Kernel, Context

Status: Draft · Spec v0

## Summary
Every Tsootr application has the same lifecycle in every kit. An **App** owns configuration and a **registry** of services. **Providers** contribute services. **Kernels** run the app as a web server, worker, scheduler or command. Every unit of work runs inside a scoped **Context**.

## 1. App (normative)
An App moves through these states, in order:

```
created → registered → booted → running → stopping → stopped
                  ↘ failed (from register or boot)
```

- `created`: configuration is loaded and validated (RFC 0003). Invalid configuration MUST fail here, with an error that names every invalid key.
- `registered`: every provider's `register` has run.
- `booted`: every provider needed by the selected kernel has booted.
- `running`: a kernel is running.
- `stopping` / `stopped`: see §5.

An App MUST NOT be a global singleton. Code reaches it through a Context or through injection (see [The Tsootr Way](../../docs/framework/00-the-tsootr-way.md) #1).

## 2. Registry (normative)
The registry maps a **key** to a **binding**. A key is a type (a class, or a type id in Rust/Go) or a named token.

| Lifetime | Meaning |
|---|---|
| `singleton` | One instance per App, created on first use |
| `scoped` | One instance per Context (request, job, command) |
| `transient` | A new instance every time it is resolved |

- Resolving a missing key MUST fail with an error that names the key **and the chain of keys that led to it**.
- A singleton MUST NOT depend on a scoped binding. Kits MUST detect this, at resolve time or at compile time.
- Kits MAY auto-construct types they can see (TS decorators, Python type hints). Kits without reflection (Rust, Go, C++) use explicit registration. The *observable* behaviour is the same.

## 3. Provider (normative)
```
Provider
  name:       string               # unique, kebab-case, e.g. "database"
  dependsOn:  [provider names]     # boot ordering
  register(app)                    # bind services; MUST NOT resolve anything
  boot(app)                        # may resolve, connect, warm up
  drain(app)                       # optional: stop taking work, let what runs finish (§5 steps 1-3)
  shutdown(app)                    # release resources; MUST be idempotent
```
- Boot order is a topological sort of `dependsOn`. A cycle MUST fail at `registered`, naming the cycle.
- If `boot` fails, the providers already booted MUST be shut down in reverse order before the error propagates.
- Shutdown runs in the reverse of boot order.
- A provider that takes work (a listener, a worker, a scheduler) drains it in `drain`, never in `shutdown`. Every booted provider's `drain` MUST finish before any provider's `shutdown` starts: a request or a job may use any provider, not only those its own provider depends on.

## 4. Kernel (normative)
A kernel is how an App runs. There are four standard kernels:

| Kernel | Started by (RFC 0009) | Unit of work |
|---|---|---|
| `http` | `tsootr serve` | HTTP request |
| `worker` | `tsootr queue:work` | Job (RFC 0006) |
| `scheduler` | `tsootr schedule:run` | Scheduled task tick |
| `console` | `tsootr <command>` | Command invocation |

A kernel declares the providers it needs. Only those providers (and the providers they depend on) are booted. For example, `console` running `db:migrate` boots the `database` provider but not the `http` provider.

## 5. Shutdown (normative)
On SIGTERM or SIGINT (or the platform equivalent):
1. Stop accepting new work (close the listener, stop claiming jobs). Steps 1 to 3 are the providers' `drain` (§3), run for all of them together.
2. Let in-flight units of work finish, up to `TSOOTR_SHUTDOWN_GRACE` seconds (default **25**, under the platform's 30 s kill).
3. Cancel whatever is still running through the Context's cancellation signal.
4. Shut down providers in reverse boot order.
5. Exit `0` on a clean shutdown, `1` if the grace period expired.

## 6. Context (normative)
A Context is created for each unit of work and is passed **explicitly** to handlers, jobs and commands.

| Member | Meaning |
|---|---|
| `id` | Unique id (ULID) for the unit of work. It is also the request id in logs |
| `get(Key)` | Resolve from the registry, using this context's scope |
| `kind` | `http` \| `job` \| `schedule` \| `command` |
| `signal` | Cancellation (fires on deadline or shutdown) |
| `deadline` | Optional absolute deadline |
| `locale` | Negotiated locale (RFC 0011) |
| `trace` | Current trace and span (W3C trace context, RFC 0010) |
| `logger` | A logger bound to `id`, `kind` and `trace` |

- Scoped bindings are disposed when the Context ends, in reverse order of creation.
- Kits MAY use ambient mechanisms internally (AsyncLocalStorage, task-locals, contextvars) to carry the Context. The **public API MUST accept the Context explicitly**.

## Per-language notes
| | TS | Rust | Python | Go |
|---|---|---|---|---|
| Provider | `class X implements Provider` | `impl Provider for X` | `class X(Provider)` | struct implementing `kit.Provider` |
| Context | `ctx: Context` argument | `ctx: Context` argument (cheap `Clone`) | `ctx: Context` argument | `ctx *kit.Context` wrapping `context.Context` |
| Cancellation | `AbortSignal` | `CancellationToken` | `asyncio` cancellation | `ctx.Done()` |

## Conformance
- `lifecycle.boot_order`: the reference app reports its boot order at `/_conformance/boot-order` (each provider with its `dependsOn`). The test checks that it is topological.
- `lifecycle.shutdown_drain`: start a slow request, send SIGTERM, assert the request completes and the process exits `0`.
- `lifecycle.missing_binding`: hit `/_conformance/missing-binding` and assert the error names the chain.
