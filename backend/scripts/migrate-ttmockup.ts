import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { client } from '../src/db/client.js'
import { storage } from '../src/storage/index.js'

/*
  iMockup → TTMockup, written out rather than pushed.

  The owner asked for surfaces to go completely: no masks, no "opens with", no
  tile laid into a room. A mockup is now a picture, a name, a category and a
  description. This script:

    1. writes EVERYTHING it is about to remove to .data/ — the rooms as they
       were, every surface row, every saved arrangement, every mask's index row
       and the mask PNGs themselves — so nothing that took someone an afternoon
       is shredded by a feature removal;
    2. deletes the mask files and their asset rows (nothing can use them now,
       and an orphan in the bucket is a cost nobody can see);
    3. renames rooms.story → description and drops the columns only the
       surfaces used (horizon, palette, props);
    4. drops room_surfaces and saved_rooms.

  Re-running is safe: every step checks what is already there. `drizzle-kit
  push` is not used because it cannot tell a rename from a drop-and-add, and
  "add description, drop story" would erase every room's text.
*/

const q = async (sql: string) => (await client.execute(sql)).rows
const tables = new Set((await q("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => String(r.name)))
const roomCols = new Set((await q('PRAGMA table_info(rooms)')).map((r) => String(r.name)))

const day = new Date().toISOString().slice(0, 10)
const dir = join(process.cwd(), '.data')
const maskDir = join(dir, `ttmockup-masks-${day}`)
mkdirSync(dir, { recursive: true })

/* ------------------------------------------------------------ 1. backup */

const hasSurfaces = tables.has('room_surfaces')
const backup = {
  takenAt: new Date().toISOString(),
  note: 'iMockup surfaces, masks and saved rooms, removed when iMockup became TTMockup. ' +
        'Mask PNGs are in the folder named in maskFolder.',
  maskFolder: maskDir,
  rooms: await q('SELECT * FROM rooms ORDER BY sort_order'),
  roomSurfaces: hasSurfaces ? await q('SELECT * FROM room_surfaces ORDER BY room_id, position') : [],
  savedRooms: tables.has('saved_rooms') ? await q('SELECT * FROM saved_rooms') : [],
  maskAssets: await q("SELECT * FROM assets WHERE kind = 'mask'"),
}

if (backup.roomSurfaces.length || backup.savedRooms.length || backup.maskAssets.length || roomCols.has('story')) {
  const file = join(dir, `ttmockup-backup-${day}.json`)
  writeFileSync(file, JSON.stringify(backup, null, 2))
  console.log(`backup: ${backup.rooms.length} rooms, ${backup.roomSurfaces.length} surfaces, ` +
              `${backup.savedRooms.length} saved rooms, ${backup.maskAssets.length} mask assets → ${file}`)
} else {
  console.log('backup: nothing left to back up')
}

/* ---------------------------------------------- 2. the mask files themselves */

let copied = 0
let missing = 0
for (const row of backup.maskAssets) {
  const key = `${String(row.storage_key)}/mask.png`
  const bytes = await storage.get(key)
  if (bytes) {
    mkdirSync(maskDir, { recursive: true })
    writeFileSync(join(maskDir, `${String(row.storage_key).replace(/\//g, '_')}.png`), bytes)
    copied++
  } else {
    missing++
  }
}
if (backup.maskAssets.length) console.log(`masks copied locally: ${copied}${missing ? ` (${missing} already gone from storage)` : ''}`)

/* Only once every copy is on disk does anything get deleted. */
for (const row of backup.maskAssets) {
  await storage.delete(`${String(row.storage_key)}/mask.png`)
  await client.execute({ sql: 'DELETE FROM assets WHERE id = ?', args: [String(row.id)] })
}
if (backup.maskAssets.length) console.log(`mask assets deleted: ${backup.maskAssets.length}`)

/* ------------------------------------------------------ 3–4. the schema */

const statements: [string, boolean][] = [
  ['ALTER TABLE rooms RENAME COLUMN story TO description', roomCols.has('story')],
  ['ALTER TABLE rooms DROP COLUMN horizon', roomCols.has('horizon')],
  ['ALTER TABLE rooms DROP COLUMN palette', roomCols.has('palette')],
  ['ALTER TABLE rooms DROP COLUMN props', roomCols.has('props')],
  ['DROP TABLE saved_rooms', tables.has('saved_rooms')],
  ['DROP TABLE room_surfaces', hasSurfaces],
]
for (const [sql, needed] of statements) {
  if (!needed) { console.log('skip ', sql); continue }
  await client.execute(sql)
  console.log('ok   ', sql)
}

const after = (await q('PRAGMA table_info(rooms)')).map((r) => String(r.name))
console.log('rooms columns:', after.join(', '))
console.log('rooms:', JSON.stringify(await q('SELECT id, name, category, length(description) AS described, render_key IS NOT NULL AS pictured FROM rooms ORDER BY sort_order')))
