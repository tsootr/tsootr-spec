import { afterAll, beforeAll, expect, test } from 'bun:test'
import { cleanup, cli, freshDatabase, kitEnv, serve } from '../lib/harness'

afterAll(cleanup)

let url: string
beforeAll(async () => {
  url = (await freshDatabase()).url
  expect((await cli(['db:migrate'], kitEnv({ DATABASE_URL: url }))).code).toBe(0)
})

/** CONFORMANCE_VALUE as the app sees it: .env says `dotenv`, .env.test says `dotenv-test`. */
async function value(extra: Record<string, string | undefined>) {
  const server = await serve(kitEnv({ DATABASE_URL: url, ...extra }))
  try {
    return ((await (await fetch(server.url('/_conformance/config'))).json()) as { value: string }).value
  } finally {
    await server.stop()
  }
}

test('config.precedence: process environment > .env.<TSOOTR_ENV> > .env; no .env file in production (RFC 0003 §2)', async () => {
  expect(await value({ TSOOTR_ENV: 'development' })).toBe('dotenv')
  expect(await value({ TSOOTR_ENV: 'test' })).toBe('dotenv-test')
  expect(await value({ TSOOTR_ENV: 'test', CONFORMANCE_VALUE: 'process' })).toBe('process')
  expect(await value({ TSOOTR_ENV: 'production' })).toBe('unset')
})

test('config.fail_fast: in production without DATABASE_URL, start-up fails and names it (RFC 0003 §1)', async () => {
  const run = await cli(['serve'], kitEnv({ TSOOTR_ENV: 'production' }))
  expect(run.code).toBe(3) // RFC 0009 §4: configuration error
  expect(run.err).toContain('DATABASE_URL')
})
