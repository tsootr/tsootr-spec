import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { cleanup, cli, freshDatabase, kitEnv, serve, spawn, specSchema, ulid, waitFor } from '../lib/harness'
import { validate } from '../lib/schema'

afterAll(cleanup)

let env: Record<string, string>
let db: Awaited<ReturnType<typeof freshDatabase>>
let server: Awaited<ReturnType<typeof serve>>
const envelopeSchema = specSchema('job-envelope')

beforeAll(async () => {
  db = await freshDatabase()
  env = kitEnv({ DATABASE_URL: db.url })
  expect((await cli(['db:migrate'], env)).code).toBe(0)
  server = await serve(env)
})
afterAll(() => server?.stop('SIGKILL'))
beforeEach(async () => {
  await db.sql`delete from tsootr_jobs`
  await db.sql`delete from tsootr_failed_jobs`
})

/** POST /_conformance/dispatch: the reference app's queue.dispatch(name, payload, options). */
async function dispatch(body: Record<string, unknown>): Promise<string | null> {
  const res = await fetch(server.url('/_conformance/dispatch'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  })
  expect(res.status, await res.clone().text()).toBe(202)
  return ((await res.json()) as { id: string | null }).id
}

const runs = async (runId: string) =>
  (await db.sql`select job, attempt, ran_at from conformance_runs where run_id = ${runId} order by id`) as {
    job: string
    attempt: number
    ran_at: Date
  }[]

/** A worker on the default queue and `x`, stopped (gracefully) once `done` holds. */
async function work(done: () => Promise<boolean>, timeoutMs = 20_000) {
  const worker = spawn(['queue:work', '--queue=default,x'], env)
  try {
    const ok = await waitFor(done, { timeoutMs, intervalMs: 100, until: worker.proc.exited })
    if (!ok) throw new Error(`the worker did not finish in time:\n${worker.output()}`)
    await Bun.sleep(300) // a job run twice would show up here
  } finally {
    expect(await worker.stop('SIGTERM'), worker.output()).toBe(0)
  }
}

test('queue.roundtrip: a dispatched job is stored as an RFC 0006 envelope and runs exactly once', async () => {
  const runId = crypto.randomUUID()
  const id = await dispatch({ name: 'conformance.echo', payload: { run_id: runId } })
  expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)

  const [row] = (await db.sql`select id, queue, name, envelope, unique_key from tsootr_jobs where id = ${id}`) as {
    id: string
    queue: string
    name: string
    envelope: Record<string, unknown>
    unique_key: string | null
  }[]
  expect(row).toMatchObject({ id, queue: 'default', name: 'conformance.echo', unique_key: null })
  expect(validate(envelopeSchema, row?.envelope)).toEqual([])
  expect(row?.envelope).toMatchObject({
    spec: 'tsootr.job/1',
    id,
    payload: { run_id: runId },
    meta: { origin: expect.any(String) },
  })

  await work(async () => (await runs(runId)).length > 0)
  expect((await runs(runId)).map((r) => [r.job, r.attempt])).toEqual([['conformance.echo', 1]])
  expect(await db.sql`select id from tsootr_jobs`).toEqual([])
})

test('queue.retry: fails twice, then succeeds: 3 runs, each later than the backoff (RFC 0006 §5)', async () => {
  const runId = crypto.randomUUID()
  await dispatch({ name: 'conformance.flaky', payload: { run_id: runId, fail_times: 2 } })
  await work(async () => (await runs(runId)).length >= 3 && !(await db.sql`select 1 from tsootr_jobs`).length)
  const all = await runs(runId)
  expect(all.map((r) => r.attempt)).toEqual([1, 2, 3])
  // conformance.flaky: fixed backoff of 500 ms, ±20% jitter
  for (let i = 1; i < all.length; i++)
    expect(
      (all[i] as { ran_at: Date }).ran_at.getTime() - (all[i - 1] as { ran_at: Date }).ran_at.getTime(),
    ).toBeGreaterThanOrEqual(400)
  expect(await db.sql`select id from tsootr_failed_jobs`).toEqual([])
})

test('queue.failed: after max_attempts the job moves to tsootr_failed_jobs with its error (RFC 0006 §5)', async () => {
  const runId = crypto.randomUUID()
  const id = await dispatch({ name: 'conformance.broken', payload: { run_id: runId } })
  await work(async () => (await db.sql`select 1 from tsootr_failed_jobs where id = ${id}`).length > 0)
  expect((await runs(runId)).map((r) => r.attempt)).toEqual([1, 2])
  const [failed] = (await db.sql`select name, queue, envelope, error from tsootr_failed_jobs where id = ${id}`) as {
    name: string
    queue: string
    envelope: Record<string, unknown>
    error: string
  }[]
  expect(failed).toMatchObject({ name: 'conformance.broken', queue: 'default' })
  expect(failed?.error).toContain('conformance.broken always fails')
  expect(validate(envelopeSchema, failed?.envelope)).toEqual([])
  expect(await db.sql`select id from tsootr_jobs`).toEqual([])
})

test('queue.after_commit: a dispatch inside a transaction that rolls back leaves no job (RFC 0006 §4)', async () => {
  await dispatch({ name: 'conformance.echo', payload: { run_id: crypto.randomUUID() }, rollback: true })
  expect(await db.sql`select id from tsootr_jobs`).toEqual([])
})

test('queue.unique: two dispatches with one unique_key make one row (RFC 0006 §4)', async () => {
  const key = `conformance:${crypto.randomUUID()}`
  const first = await dispatch({ name: 'conformance.echo', payload: { run_id: 'u1' }, unique_key: key })
  const second = await dispatch({ name: 'conformance.echo', payload: { run_id: 'u2' }, unique_key: key })
  expect(first).not.toBeNull()
  expect(second).toBeNull()
  expect((await db.sql`select id from tsootr_jobs where unique_key = ${key}`).map((r: { id: string }) => r.id)).toEqual(
    [first],
  )
})

test('queue.cross_kit: a job another kit enqueued on queue x is run; an unknown name is failed (RFC 0006 §2, §5)', async () => {
  // the suite plays kit A: it writes envelopes by RFC 0006 alone, including a field this kit does not know
  const insert = async (name: string, payload: unknown) => {
    const now = new Date()
    const id = ulid(now.getTime())
    const envelope = {
      spec: 'tsootr.job/1',
      id,
      name,
      queue: 'x',
      payload,
      attempt: 0,
      max_attempts: 1,
      backoff: { strategy: 'fixed', base_ms: 0 },
      timeout_ms: 30_000,
      available_at: now.toISOString(),
      created_at: now.toISOString(),
      unique_key: null,
      meta: { origin: 'rust' },
      future_field: { kept: true },
    }
    await db.sql`insert into tsootr_jobs (id, queue, name, envelope) values (${id}, 'x', ${name}, ${envelope})`
    return id
  }
  const runId = crypto.randomUUID()
  await insert('conformance.echo', { run_id: runId })
  const unknown = await insert('conformance.no_such_job', {})

  await work(
    async () =>
      (await runs(runId)).length > 0 &&
      (await db.sql`select 1 from tsootr_failed_jobs where id = ${unknown}`).length > 0,
  )
  expect((await runs(runId)).map((r) => r.job)).toEqual(['conformance.echo'])
  const [failed] = (await db.sql`select envelope from tsootr_failed_jobs where id = ${unknown}`) as {
    envelope: Record<string, unknown>
  }[]
  expect(failed?.envelope.future_field).toEqual({ kept: true }) // unknown fields are preserved (§2)
})
