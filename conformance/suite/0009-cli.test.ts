import { afterAll, beforeAll, expect, test } from 'bun:test'
import { cleanup, cli, freshDatabase, kit, kitEnv, specSchema } from '../lib/harness'
import { validate } from '../lib/schema'

afterAll(cleanup)

let env: Record<string, string>
beforeAll(async () => {
  env = kitEnv({ DATABASE_URL: (await freshDatabase()).url })
})

test('cli.contract: doctor --json has the shared shape; read-only; ok exits 0 (RFC 0009 §5)', async () => {
  const run = await cli(['doctor', '--json'], env)
  const report = JSON.parse(run.out)
  expect(validate(specSchema('doctor'), report)).toEqual([])
  expect(report).toMatchObject({ kit: kit.kit, env: 'test', app: { name: 'conformance' } })
  expect(run.code, run.out).toBe(report.ok ? 0 : 1)
  const migrations = report.checks.find((c: { name: string }) => c.name === 'migrations')
  expect(migrations?.status).toBe('warn') // nothing applied yet, and doctor did not apply anything

  expect((await cli(['db:migrate'], env)).code).toBe(0)
  const after = JSON.parse((await cli(['doctor', '--json'], env)).out)
  expect(after.ok).toBe(true)
  expect(after.checks.find((c: { name: string }) => c.name === 'database')?.status).toBe('ok')
  expect(after.checks.find((c: { name: string }) => c.name === 'migrations')?.status).toBe('ok')
})

test('layout.check: doctor finds the conformance module, listed, with its roles (RFC 0002)', async () => {
  const report = JSON.parse((await cli(['doctor', '--json'], env)).out)
  expect(report.checks.find((c: { name: string }) => c.name === 'layout')?.status).toBe('ok')
  const module = report.modules.find((m: { name: string }) => m.name === 'conformance')
  expect(module).toMatchObject({ listed: true })
  expect(module.roles).toEqual(expect.arrayContaining(['routes', 'jobs', 'migrations']))
})

test('manifest.validate: doctor validates tsootr.toml and reports its processes (RFC 0004)', async () => {
  const report = JSON.parse((await cli(['doctor', '--json'], env)).out)
  expect(report.checks.find((c: { name: string }) => c.name === 'manifest')?.status).toBe('ok')
  expect(report.processes).toEqual([
    { name: 'web', command: 'tsootr serve' },
    { name: 'worker', command: 'tsootr queue:work --queue=default,x' },
  ])
})

test('cli.contract: db:status --json has the shared shape (RFC 0009 §6)', async () => {
  const run = await cli(['db:status', '--json'], env)
  expect(run.code, run.err).toBe(0)
  const report = JSON.parse(run.out)
  expect(validate(specSchema('db-status'), report)).toEqual([])
  const ours = report.migrations.filter((m: { module: string }) => m.module === 'conformance')
  expect(ours.length).toBe(3)
  for (const m of ours) expect(m).toMatchObject({ applied: true, changed: false, file: true })
})

test('cli.contract: exit codes: 2 for a bad flag, 3 without DATABASE_URL (RFC 0009 §4)', async () => {
  expect((await cli(['db:migrate', '--no-such-flag'], env)).code).toBe(2)
  expect((await cli(['no:such-verb'], env)).code).toBe(2)
  const { DATABASE_URL: _, ...without } = env
  const missing = await cli(['db:migrate'], without)
  expect(missing.code).toBe(3)
  expect(missing.err).toContain('DATABASE_URL')
})
