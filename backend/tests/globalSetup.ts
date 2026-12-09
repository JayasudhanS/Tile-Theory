import { execFileSync } from 'node:child_process'
import { rmSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const TEST_DB = join(ROOT, '.data', 'test.db')
const TEST_ASSETS = join(ROOT, '.data', 'test-assets')

/*
  Build a disposable database before any test runs.

  The URL is set here rather than in a .env file so it is impossible to point a
  test run at the development database by forgetting a flag — config.ts reads
  DATABASE_URL, and by the time any test imports it, this has already won.
*/
export async function setup() {
  process.env.DATABASE_URL = `file:${TEST_DB}`
  process.env.ASSETS_DIR = TEST_ASSETS
  /* Never a real bucket — see the note in vitest.config.ts. */
  process.env.STORAGE_DRIVER = 'local'
  process.env.NODE_ENV = 'test'

  /* Start from an empty upload store, so one run never inherits another's
     files and nothing leaks into the development store. */
  rmSync(TEST_ASSETS, { recursive: true, force: true })

  mkdirSync(join(ROOT, '.data'), { recursive: true })
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(TEST_DB + suffix, { force: true })
  }

  const run = (args: string[]) =>
    execFileSync('npx', args, {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: `file:${TEST_DB}` },
      stdio: 'pipe',
      shell: process.platform === 'win32',
    })

  run(['drizzle-kit', 'push', '--force'])
  run(['tsx', 'tests/fixtures/seed.ts'])
}

export async function teardown() {
  /*
    Best-effort. On Windows the libsql handle may still be open as the run
    exits, and an EPERM here would fail an otherwise green suite over a
    temporary file. setup() deletes it at the start of the next run anyway,
    which is the deletion that actually matters for isolation.
  */
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      rmSync(TEST_DB + suffix, { force: true })
    } catch { /* the next run will clear it */ }
  }
  try {
    rmSync(TEST_ASSETS, { recursive: true, force: true })
  } catch { /* the next run will clear it */ }
}
