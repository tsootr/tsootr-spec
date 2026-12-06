import { afterAll, afterEach, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  checksum,
  cleanup,
  cli,
  freshDatabase,
  installMigrations,
  kitEnv,
  MIGRATIONS_DIR,
  REFERENCE_MIGRATIONS,
  specSchema,
} from '../lib/harness'
import { validate } from '../lib/schema'

afterAll(cleanup)

const reference = installMigrations()
const text = (id: string) => readFileSync(join(REFERENCE_MIGRATIONS, `${id}.sql`), 'utf8')
afterEach(() => installMigrations()) // undo an edited copy

type Row = { id: string; module: string; checksum: string; batch: number }

test('migrations.apply: every file once, one batch, RFC 0005 checksums, tables created (RFC 0005 §3, §4, §6)', async () => {
  const db = await freshDatabase()
  const run = await cli(['db:migrate'], kitEnv({ DATABASE_URL: db.url }))
  expect(run.code, run.out + run.err).toBe(0)

  const rows = (await db.sql`select id, module, checksum, batch from tsootr_migrations order by id`) as Row[]
  const ours = rows.filter((r) => reference.includes(r.id))
  expect(ours.map((r) => r.id)).toEqual(reference)
  for (const r of ours) {
    expect(r.module).toBe('conformance')
    expect(r.checksum, `${r.id}: checksum of the normalized up section`).toBe(checksum(text(r.id)))
  }
  expect(new Set(rows.map((r) => r.batch))).toEqual(new Set([1]))
  const tables =
    await db.sql`select to_regclass('conformance_runs')::text as runs, to_regclass('conformance_notes')::text as notes,
    to_regclass('conformance_notes_body')::text as idx, to_regclass('tsootr_jobs')::text as jobs`
  expect(tables[0]).toEqual({
    runs: 'conformance_runs',
    notes: 'conformance_notes',
    idx: 'conformance_notes_body',
    jobs: 'tsootr_jobs',
  })

  const again = await cli(['db:migrate'], kitEnv({ DATABASE_URL: db.url }))
  expect(again.code).toBe(0)
  expect(Number((await db.sql`select count(*) as n from tsootr_migrations`)[0].n)).toBe(rows.length)
})

test('migrations.lock: two db:migrate at once apply each file exactly once (RFC 0005 §5)', async () => {
  const db = await freshDatabase()
  const env = kitEnv({ DATABASE_URL: db.url })
  const [a, b] = await Promise.all([cli(['db:migrate'], env), cli(['db:migrate'], env)])
  expect(a.code, a.out + a.err).toBe(0)
  expect(b.code, b.out + b.err).toBe(0)
  const counts = await db.sql`select id, count(*)::int as n from tsootr_migrations group by id having count(*) > 1`
  expect(counts).toEqual([])
  const ours = await db.sql`select count(*)::int as n from tsootr_migrations where module = 'conformance'`
  expect(ours[0].n).toBe(reference.length)
})

test('migrations.changed: an applied file that was edited stops db:migrate, naming it (RFC 0005 §4)', async () => {
  const db = await freshDatabase()
  const env = kitEnv({ DATABASE_URL: db.url })
  expect((await cli(['db:migrate'], env)).code).toBe(0)
  const edited = reference[0] as string
  // an edit inside the up section (the down section is not part of the checksum)
  const path = join(MIGRATIONS_DIR, `${edited}.sql`)
  writeFileSync(path, text(edited).replace('-- tsootr:up\n', '-- tsootr:up\n-- edited after it ran\n'))
  if (checksum(readFileSync(path, 'utf8')) === checksum(text(edited)))
    throw new Error('the edit must change the checksum')

  const run = await cli(['db:migrate'], env)
  expect(run.code).toBe(4) // RFC 0009 §4: conflicting migrations
  expect(run.out + run.err).toContain(edited)
  const status = await cli(['db:status', '--json'], env)
  const row = (JSON.parse(status.out) as { migrations: { id: string; changed: boolean }[] }).migrations.find(
    (m) => m.id === edited,
  )
  expect(row?.changed).toBe(true)
})

test('migrations.cross_kit: migrations applied by another kit are reported as applied, never run again (RFC 0005)', async () => {
  // the suite plays kit A: it applies the reference migrations itself, by RFC 0005 alone
  const db = await freshDatabase()
  await db.sql.unsafe(`create table tsootr_migrations (id text primary key, module text not null, checksum text not null,
    batch integer not null, applied_at timestamptz not null default now(), duration_ms integer not null)`)
  for (const id of reference) {
    const up = text(id).replace(/\r\n?/g, '\n').split('-- tsootr:up')[1]?.split('-- tsootr:down')[0] as string
    await db.sql.unsafe(up)
    await db.sql`insert into tsootr_migrations (id, module, checksum, batch, duration_ms)
      values (${id}, 'conformance', ${checksum(text(id))}, 1, 0)`
  }
  await db.sql`insert into tsootr_migrations (id, module, checksum, batch, duration_ms)
    values ('20260101_000009_applied_elsewhere', 'billing', 'abc', 1, 0)`

  const env = kitEnv({ DATABASE_URL: db.url })
  const status = await cli(['db:status', '--json'], env)
  expect(status.code, status.err).toBe(0)
  const report = JSON.parse(status.out)
  expect(validate(specSchema('db-status'), report)).toEqual([])
  const byId = new Map((report.migrations as { id: string }[]).map((m) => [m.id, m]))
  for (const id of reference)
    expect(byId.get(id)).toMatchObject({ applied: true, batch: 1, changed: false, file: true })
  expect(byId.get('20260101_000009_applied_elsewhere')).toMatchObject({ applied: true, module: 'billing', file: false })

  // B migrates its own pending files (its packages'), never A's again
  const run = await cli(['db:migrate'], env)
  expect(run.code, run.out + run.err).toBe(0)
  const ours = await db.sql`select batch from tsootr_migrations where module = 'conformance'`
  expect(ours.map((r: { batch: number }) => r.batch)).toEqual(reference.map(() => 1))
})
