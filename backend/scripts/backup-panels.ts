import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { client } from '../src/db/client.js'

/*
  Everything the display-panel feature ever stored, written to one file before
  the tables go.

  The owner asked for iMerchandise to be removed completely, and removing a
  feature should not quietly shred data that took someone an afternoon to
  enter. The rows are worthless to the running app after this and priceless if
  anybody ever says "what was on that wall?".
*/

const panels = await client.execute('SELECT * FROM panels ORDER BY sort_order')
const joins = await client.execute('SELECT * FROM panel_products ORDER BY panel_id, position')

const dir = join(process.cwd(), '.data')
mkdirSync(dir, { recursive: true })
const file = join(dir, `panels-backup-${new Date().toISOString().slice(0, 10)}.json`)

writeFileSync(file, JSON.stringify({
  takenAt: new Date().toISOString(),
  note: 'Display panels (iMerchandise), removed from Tile Theory. Restore by recreating the panels and panel_products tables from git history.',
  panels: panels.rows,
  panelProducts: joins.rows,
}, null, 2))

const withImage = panels.rows.filter((r) => r.image_key).length
console.log(`panels: ${panels.rows.length} (${withImage} with an uploaded photograph)`)
console.log(`panel_products: ${joins.rows.length}`)
console.log('written to', file)
