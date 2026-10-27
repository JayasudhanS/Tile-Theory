import { defineConfig } from 'vitest/config'
import { join } from 'node:path'

/*
  Uploads go to a throwaway directory as well as the database.

  Without this the suite writes real files into backend/assets/uploads — the
  DEVELOPMENT store — and leaves them there. The rows disappear with test.db;
  the bytes do not, so every run silently accumulated orphaned PDFs and videos
  that nothing referenced and nothing would ever clean up.
*/
const TEST_ASSETS = join(import.meta.dirname, '.data', 'test-assets')

/* globalSetup runs in its own process, so the workers are told separately —
   otherwise they would quietly open the DEVELOPMENT database instead. */
const TEST_DB = `file:${join(import.meta.dirname, '.data', 'test.db')}`

/*
  Tests run against a THROWAWAY database, never the development one.

  globalSetup builds it from the real schema and the real seed, so what the
  tests exercise is the same shape the showroom runs — a hand-written fixture
  would drift from the schema and start passing while production broke.

  Single fork, no parallelism: these tests share one SQLite file, and running
  them concurrently would have them fighting over the same rows.
*/
export default defineConfig({
  test: {
    globalSetup: ['./tests/globalSetup.ts'],
    /*
      STORAGE_DRIVER is pinned to 'local' for the same reason DATABASE_URL is:
      once backend/.env carries real R2 credentials, a test run would otherwise
      inherit them and upload its fixtures into the PRODUCTION bucket — where
      nothing would ever clean them up and a failed cleanup would delete real
      assets. Tests touch disk, never a bucket.
    */
    env: {
      DATABASE_URL: TEST_DB,
      ASSETS_DIR: TEST_ASSETS,
      STORAGE_DRIVER: 'local',
      NODE_ENV: 'test',
      /* The GPU upscaler is slow and machine-specific; tests use the plain
         enhancement path, the same whether or not Real-ESRGAN is installed. */
      REALESRGAN_BIN: 'tests-use-the-plain-enhancement',
    },
    pool: 'forks',
    maxForks: 1,
    minForks: 1,
    fileParallelism: false,
    include: ['tests/**/*.test.ts'],
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
})
