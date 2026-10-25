import { mkdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { sql } from 'drizzle-orm'
import { ROOT, DATABASE_URL } from '../src/config.js'
import { db } from '../src/db/client.js'

/*
  Takes a consistent copy of the database, while the server keeps running.

    npm run db:backup                       → backend/.data/backups/tile-theory-<time>.db
    npm run db:backup -- /mnt/backups/x.db  → exactly there

  Uses SQLite's VACUUM INTO, which writes a complete, tidy snapshot in one
  transaction — unlike copying the .db file by hand, which can catch it half
  way through a write (the -wal file holds recent changes the .db file does not
  yet have). The copy is then opened and checked before the script says "done".

  A hosted Turso database is backed up from Turso's own tooling, not from here.

  This protects the DATABASE. Uploaded photos, panoramas and documents are
  files: with STORAGE_DRIVER=local they live in backend/assets/uploads and need
  their own backup; with r2 they are in the bucket. See DEPLOYMENT.md → Backups.
*/

if (!DATABASE_URL.startsWith('file:')) {
  console.error('This backs up a local database file. DATABASE_URL points at a hosted database — use its own backup tooling.')
  process.exit(1)
}

const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)
const target = resolve(process.argv[2] ?? join(ROOT, '.data', 'backups', `tile-theory-${stamp}.db`))
mkdirSync(dirname(target), { recursive: true })

/* VACUUM INTO refuses an existing file, which is the right behaviour: a backup
   must never silently overwrite an earlier one. */
try {
  await db.run(sql.raw(`VACUUM INTO '${target.replace(/'/g, "''")}'`))
} catch (err) {
  console.error(`Backup failed: ${(err as Error).message}`)
  process.exit(1)
}

/* Open the copy and check it, so "done" means a usable file. */
const { createClient } = await import('@libsql/client')
const copy = createClient({ url: `file:${target}` })
const check = (await copy.execute('PRAGMA integrity_check')).rows[0]
const users = (await copy.execute('select count(*) as n from users')).rows[0]
copy.close()
if (!check || Object.values(check)[0] !== 'ok') {
  console.error(`The backup was written but did not pass the integrity check: ${JSON.stringify(check)}`)
  process.exit(1)
}
console.log(`Backed up to ${target}`)
console.log(`  ${(statSync(target).size / 1024).toFixed(0)} KB · integrity ok · ${users?.n ?? '?'} accounts`)
process.exit(0)
