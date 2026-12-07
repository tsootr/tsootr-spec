import { afterAll, beforeAll, expect, test } from 'bun:test'
import { cleanup, cli, freshDatabase, kitEnv, serve } from '../lib/harness'

afterAll(cleanup)

let env: Record<string, string>
let server: Awaited<ReturnType<typeof serve>>

beforeAll(async () => {
  const db = await freshDatabase()
  env = kitEnv({ DATABASE_URL: db.url })
  expect((await cli(['db:migrate'], env)).code).toBe(0)
  server = await serve(env)
})
afterAll(() => server?.stop('SIGKILL'))

test('lifecycle.boot_order: each provider boots after those it depends on (RFC 0001 §3)', async () => {
  const res = await fetch(server.url('/_conformance/boot-order'))
  expect(res.status).toBe(200)
  const { providers } = (await res.json()) as { providers: { name: string; depends_on: string[] }[] }
  expect(providers.length).toBeGreaterThan(0)
  const position = new Map(providers.map((p, i) => [p.name, i]))
  for (const [i, p] of providers.entries())
    for (const dependency of p.depends_on)
      expect(position.get(dependency), `${p.name} booted before its dependency ${dependency}`).toBeLessThan(i)
})

test('lifecycle.missing_binding: the error names the missing key and the chain that led to it (RFC 0001 §2)', async () => {
  const res = await fetch(server.url('/_conformance/missing-binding'), { headers: { accept: 'application/json' } })
  expect(res.status).toBe(500)
  // in development and test the error reaches the response; the log has it in every environment
  const reported = `${await res.text()}\n${server.output()}`
  expect(reported).toContain('conformance.missing')
  expect(reported).toContain('conformance.service')
})

test('lifecycle.shutdown_drain: SIGTERM lets the request in flight finish, then exits 0 (RFC 0001 §5)', async () => {
  const own = await serve(env)
  const slow = fetch(own.url('/_conformance/slow?ms=1500'))
  await Bun.sleep(300)
  own.proc.kill('SIGTERM')
  const res = await slow
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ done: true })
  expect(await own.stop('SIGTERM'), own.output()).toBe(0)
})

test('lifecycle.drain_before_shutdown: a request in flight can still use the database after SIGTERM (RFC 0001 §3, §5)', async () => {
  const own = await serve(env)
  const slow = fetch(own.url('/_conformance/slow?ms=1500&db=1'))
  await Bun.sleep(300)
  own.proc.kill('SIGTERM')
  const res = await slow
  expect(res.status, own.output()).toBe(200)
  expect(await res.json()).toEqual({ done: true })
  expect(await own.stop('SIGTERM'), own.output()).toBe(0)
})
