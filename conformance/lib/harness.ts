/**
 * What every suite file uses to drive a kit from the outside: its CLI, its HTTP server, its worker, and throwaway
 * databases. The kit is described by the `kit.json` named in `TSOOTR_CONFORMANCE_KIT` (see README.md).
 */
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { SQL } from 'bun'
import type { Schema } from './schema'

export type Kit = {
  /** `ts`, `rust`, `python`, `go` or `cpp`: the kit's `app.kit` (RFC 0004). */
  kit: string
  /** The reference app's folder, relative to kit.json. */
  app: string
  /** How to run the kit CLI, before the verb: `["bun", "--no-env-file", "../packages/cli/src/bin.ts"]`. Paths
   * starting with `./` or `../` are relative to kit.json. The CLI runs in the app's folder. */
  cli: string[]
}

const kitFile = process.env.TSOOTR_CONFORMANCE_KIT
if (!kitFile) throw new Error('Set TSOOTR_CONFORMANCE_KIT to the kit.json of the kit under test (run.ts does it)')
const kitDir = dirname(resolve(kitFile))
const raw = JSON.parse(readFileSync(kitFile, 'utf8')) as Kit
const local = (p: string) => (p.startsWith('./') || p.startsWith('../') ? resolve(kitDir, p) : p)
export const kit: Kit = { ...raw, app: resolve(kitDir, raw.app), cli: raw.cli.map(local) }

const ADMIN_URL = process.env.DATABASE_URL
if (!ADMIN_URL) throw new Error('Set DATABASE_URL to a PostgreSQL server where throwaway databases can be created')

/** A key for TSOOTR_APP_KEY: 32 bytes, base64 (RFC 0003). */
export const APP_KEY = Buffer.alloc(32, 7).toString('base64')

/** Where the suite installs its reference migrations (module `conformance`). */
export const MIGRATIONS_DIR = join(kit.app, 'modules/conformance/migrations')
export const REFERENCE_MIGRATIONS = join(import.meta.dir, '../migrations')

/** Copy the reference migrations into the app (again, so an edited copy from an earlier run is replaced). */
export function installMigrations(): string[] {
  mkdirSync(MIGRATIONS_DIR, { recursive: true })
  const files = readdirSync(REFERENCE_MIGRATIONS)
    .filter((f) => f.endsWith('.sql'))
    .sort()
  for (const f of files) copyFileSync(join(REFERENCE_MIGRATIONS, f), join(MIGRATIONS_DIR, f))
  return files.map((f) => f.slice(0, -4))
}
installMigrations()

/** The environment of a kit process: none of the runner's own TSOOTR_* or DATABASE_* values leak in. */
export function kitEnv(extra: Record<string, string | undefined> = {}): Record<string, string> {
  const env: Record<string, string | undefined> = {}
  for (const [k, v] of Object.entries(process.env))
    if (!/^(TSOOTR_|DATABASE_|LOG_|OTEL_|CONFORMANCE_|PORT$|HOST$)/.test(k)) env[k] = v
  Object.assign(env, { TSOOTR_ENV: 'test', TSOOTR_APP_KEY: APP_KEY, LOG_FORMAT: 'json' }, extra)
  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined))
}

export type Run = { code: number; out: string; err: string }

/** Run a kit verb to completion: `await cli(['db:migrate'], env)`. Killed after `timeoutMs` (a verb that hangs). */
export async function cli(args: string[], env: Record<string, string>, timeoutMs = 60_000): Promise<Run> {
  const proc = Bun.spawn([...kit.cli, ...args], { cwd: kit.app, env, stdout: 'pipe', stderr: 'pipe' })
  const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs)
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  const code = await proc.exited
  clearTimeout(timer)
  return { code, out, err }
}

/** A long-running kit process (`serve`, `queue:work`), its output collected as it comes. */
export function spawn(args: string[], env: Record<string, string>) {
  const proc = Bun.spawn([...kit.cli, ...args], { cwd: kit.app, env, stdout: 'pipe', stderr: 'pipe' })
  let output = ''
  const decoder = new TextDecoder()
  const pump = async (stream: ReadableStream<Uint8Array>) => {
    for await (const chunk of stream) output += decoder.decode(chunk)
  }
  const done = Promise.all([pump(proc.stdout), pump(proc.stderr)])
  return {
    proc,
    output: () => output,
    /** Send `signal` and wait for the exit code (and the last output). */
    async stop(signal: NodeJS.Signals = 'SIGTERM'): Promise<number> {
      proc.kill(signal)
      const code = await proc.exited
      await done
      return code
    },
  }
}

/** A port nothing listens on: asked from the OS, so it is never already taken. */
export function freePort(): number {
  const server = Bun.serve({ port: 0, fetch: () => new Response() })
  const { port } = server
  server.stop(true)
  return port as number
}

/** `serve` on a free port, once `/_health` answers 200 (RFC 0004). */
export async function serve(env: Record<string, string>) {
  const port = freePort()
  const server = spawn(['serve'], { ...env, PORT: String(port) })
  const base = `http://127.0.0.1:${port}`
  const ready = await waitFor(async () => (await fetch(`${base}/_health`).catch(() => null))?.status === 200, {
    timeoutMs: 30_000,
    until: server.proc.exited,
  })
  if (!ready) {
    const code = await server.stop('SIGKILL')
    throw new Error(`serve did not answer /_health (exit ${code}):\n${server.output()}`)
  }
  return { ...server, base, url: (path: string) => `${base}${path}` }
}

/** Poll `check` until it is true; false after `timeoutMs`, or as soon as `until` settles. */
export async function waitFor(
  check: () => boolean | Promise<boolean>,
  {
    timeoutMs = 20_000,
    intervalMs = 100,
    until,
  }: { timeoutMs?: number; intervalMs?: number; until?: Promise<unknown> } = {},
): Promise<boolean> {
  let settled = false
  until?.then(() => {
    settled = true
  })
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (await check()) return true
    if (settled) return false
    await Bun.sleep(intervalMs)
  }
  return false
}

const cleanups: (() => Promise<void>)[] = []

/**
 * Drop this file's databases. Each suite file calls `afterAll(cleanup)` at its top level: Bun runs hooks registered
 * inside other hooks or tests at the wrong time, and this module is shared by every file of the run.
 */
export async function cleanup(): Promise<void> {
  for (const fn of cleanups.splice(0)) await fn()
}

/** A new, empty database, dropped by `cleanup()`. */
export async function freshDatabase() {
  const name = `tsootr_conformance_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  const base = new URL(ADMIN_URL as string)
  const admin = new SQL(Object.assign(new URL(base), { pathname: '/postgres' }).toString(), { max: 1 })
  await admin.unsafe(`create database "${name}"`)
  const url = Object.assign(new URL(base), { pathname: `/${name}` }).toString()
  const sql = new SQL(url, { max: 2 })
  cleanups.push(async () => {
    await sql.close()
    await admin.unsafe(`drop database if exists "${name}" with (force)`)
    await admin.close()
  })
  return { url, sql }
}

/** RFC 0005 §4: sha256 (lowercase hex) of the up section, normalized. Computed here, not by the kit. */
export function checksum(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const start = lines.findIndex((l) => l.trim() === '-- tsootr:up')
  const end = lines.findIndex((l, i) => i > start && l.trim() === '-- tsootr:down')
  const up = lines.slice(start + 1, end === -1 ? undefined : end).map((l) => l.trimEnd())
  while (up.length && up[0] === '') up.shift()
  while (up.length && up[up.length - 1] === '') up.pop()
  return createHash('sha256').update(up.join('\n')).digest('hex')
}

/** RFC 0006: a ULID (Crockford base32, 48-bit time first), made by the suite when it plays another kit. */
export function ulid(time = Date.now()): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  let out = ''
  for (let t = time, i = 0; i < 10; i++, t = Math.floor(t / 32)) out = alphabet[t % 32] + out
  for (const byte of crypto.getRandomValues(new Uint8Array(16))) out += alphabet[byte % 32]
  return out
}

/** A JSON Schema of the spec (`schemas/<name>.schema.json`). */
export function specSchema(name: string): Schema {
  return JSON.parse(readFileSync(join(import.meta.dir, `../../schemas/${name}.schema.json`), 'utf8')) as Schema
}

/** The JSON lines of a process's output (logs are JSON with LOG_FORMAT=json; other lines are skipped). */
export function jsonLines(output: string): Record<string, unknown>[] {
  return output
    .split('\n')
    .filter((l) => l.startsWith('{'))
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as Record<string, unknown>]
      } catch {
        return []
      }
    })
}
