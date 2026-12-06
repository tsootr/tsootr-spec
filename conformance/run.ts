#!/usr/bin/env bun
/**
 * Run the conformance suite against a kit:
 *
 *   DATABASE_URL=postgres://… bun conformance/run.ts path/to/kit.json [-t queue.]
 *
 * DATABASE_URL is a PostgreSQL server where the suite may create and drop throwaway databases. Extra arguments go to
 * `bun test` (`-t <pattern>` runs some tests only). Exits with the suite's status.
 */
import { resolve } from 'node:path'

const [kitJson, ...rest] = Bun.argv.slice(2)
if (!kitJson) {
  console.error('Usage: bun conformance/run.ts <kit.json> [bun test options]')
  process.exit(2)
}
if (!process.env.DATABASE_URL) {
  console.error('Set DATABASE_URL to a PostgreSQL server where the suite may create databases')
  process.exit(3)
}

const proc = Bun.spawn([process.execPath, '--no-env-file', 'test', './suite', '--timeout', '120000', ...rest], {
  cwd: import.meta.dir,
  env: { ...process.env, TSOOTR_CONFORMANCE_KIT: resolve(kitJson) },
  stdout: 'inherit',
  stderr: 'inherit',
})
process.exit(await proc.exited)
