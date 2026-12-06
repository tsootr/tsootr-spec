import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, cli, freshDatabase, kit, kitEnv, serve, specSchema } from '../lib/harness'
import { validate } from '../lib/schema'

afterAll(cleanup)

let server: Awaited<ReturnType<typeof serve>>
let manifest: { entries: Record<string, { js?: string; css?: string[] }>; islands: Record<string, string> }

beforeAll(async () => {
  const env = kitEnv({ DATABASE_URL: (await freshDatabase()).url })
  const build = await cli(['build'], env)
  expect(build.code, build.out + build.err).toBe(0)
  manifest = JSON.parse(readFileSync(join(kit.app, 'public/build/manifest.json'), 'utf8'))
  server = await serve(env)
})
afterAll(() => server?.stop('SIGKILL'))

const page = async (path: string) => {
  const res = await fetch(server.url(path), { headers: { accept: 'text/html' } })
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toStartWith('text/html')
  return res.text()
}

/** The attributes of the first `<tag …>` in `html`, unescaped. */
function attributes(html: string, tag: string): Record<string, string> | undefined {
  const open = new RegExp(`<${tag}\\b([^>]*)>`).exec(html)?.[1]
  if (open === undefined) return undefined
  const unescape = (v: string) =>
    v
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
  return Object.fromEntries([...open.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], unescape(m[2] as string)]))
}

test('views.island_markup: the island marker, its props, the page data and the manifest (RFC 0012 §2–§6)', async () => {
  expect(validate(specSchema('asset-manifest'), manifest)).toEqual([])
  const html = await page('/_conformance/island')

  // §2, §3: the id names the component file; the props are the serialized object (§4)
  const marker = attributes(html, 'tsootr-island')
  expect(marker).toMatchObject({ 'data-island': 'conformance/counter', 'data-hydrate': 'visible' })
  expect(JSON.parse(marker?.['data-props'] ?? 'null')).toEqual({
    start: 1,
    label: 'clicks',
    big: '9007199254740993',
    at: '2027-05-14T08:00:00.000Z',
  })
  expect(html).toMatch(/<tsootr-island[^>]*>[\s\S]*clicks 1[\s\S]*<\/tsootr-island>/) // server-rendered (no data-ssr)
  expect(html).toContain('tsootr-island{display:contents}')

  // §5: the page data, once
  const scripts = [...html.matchAll(/<script type="application\/json" id="tsootr-data">([\s\S]*?)<\/script>/g)]
  expect(scripts).toHaveLength(1)
  const data = JSON.parse(scripts[0]?.[1] as string)
  expect(validate(specSchema('page-data'), data)).toEqual([])
  expect(data.locale).toBe(data.chain[0])
  expect(data.islands).toEqual({ 'conformance/counter': manifest.islands['conformance/counter'] })

  // §6: the entry's script and the island's chunk, served
  const client = manifest.entries.client?.js as string
  expect(html).toContain(`src="${client}"`)
  for (const url of [client, manifest.islands['conformance/counter'] as string]) {
    const res = await fetch(server.url(url))
    expect(res.status, url).toBe(200)
    expect(res.headers.get('content-type'), url).toContain('javascript')
  }
})

test('views.no_islands: the same component without hydrate is plain HTML, and the page has no script (RFC 0012)', async () => {
  const html = await page('/_conformance/static')
  expect(html).toContain('clicks 1')
  expect(html).not.toContain('<tsootr-island')
  expect(html).not.toMatch(/<script\b/)
  // the entry's CSS is linked on every page
  for (const css of manifest.entries.client?.css ?? []) expect(html).toContain(`href="${css}"`)
})

test('views.redirect: an island request that redirects gets 204 and X-Tsootr-Redirect; a form gets a 3xx (RFC 0012 §7)', async () => {
  const island = await fetch(server.url('/_conformance/redirect'), {
    method: 'POST',
    redirect: 'manual',
    headers: { accept: 'application/json', 'x-tsootr-request': '1' },
  })
  expect(island.status).toBe(204)
  expect(new URL(island.headers.get('x-tsootr-redirect') ?? '', server.base).pathname).toBe('/_conformance/static')

  const form = await fetch(server.url('/_conformance/redirect'), { method: 'POST', redirect: 'manual' })
  expect(form.status).toBeGreaterThanOrEqual(300)
  expect(form.status).toBeLessThan(400)
  expect(new URL(form.headers.get('location') ?? '', server.base).pathname).toBe('/_conformance/static')
})
