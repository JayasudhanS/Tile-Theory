import { client } from '../src/db/client.js'

/*
  SAMPLE CATALOGUE SIZES, IN WHOLE FEET — and true to each tile's photograph.

  The sample tiles were listed in sizes no showroom quotes (200 × 200, 100 ×
  200, 150 × 300) and, worse, sizes their own photographs contradict: Emerald
  Metro was "150 × 300" (1:2) while its photo shows 1:4 bricks, and the mosaics
  were listed by CHIP while Black Penny Round was listed by sheet, so one
  mosaic came out as a floor of giant circles. Every sample is now a standard
  feet format, and every mosaic is listed as the 1 × 1 ft sheet it is sold as
  (ai/tileRules.ts isSheet — the photograph is that one sheet).

    GC-001 White Square Gloss     1 × 1 ft    300 × 300
    GC-002 White Grid Matt        1 × 1 ft    300 × 300   (was 200 × 200)
    GC-003 Black Grid Matt        1 × 1 ft    300 × 300   (was 200 × 200)
    GC-004 Emerald Metro          ¼ × 1 ft     75 × 300   (was 150 × 300; photo is 1:4 bricks)
    GC-005 Navy Rectangle         1 × 2 ft    300 × 600   (was 100 × 200)
    MO-001 Silver Square Mosaic   1 × 1 ft sheet          (was 50 × 50, the chip)
    MO-002 Black Penny Round      1 × 1 ft sheet
    MO-003 Aqua Pool Mosaic       1 × 1 ft sheet          (was 50 × 50, the chip)
    MO-004 Frost Mosaic           1 × 1 ft sheet          (was 25 × 25, the chip)
    MS-001 Beige Marble Polished  2 × 2 ft    600 × 600
    MS-002 Chessboard Marble      1 × 1 ft    300 × 300
    MS-003 Cartago Grey           1 × 3 ft    300 × 900   (was 100 × 300; photo is 1:3 strips)
    MS-004 Brown Terrazzo         2 × 2 ft    600 × 600
    TC-001 Terracotta Square      1 × 1 ft    300 × 300   (was 200 × 200)
    TC-002 Sand Diagonal Ceramic  1 × 1 ft    300 × 300

  A saved board that still used a tile's OLD catalogue size (never changed by
  hand) follows it to the new one; a size somebody set on purpose is kept.

  Idempotent. Back the database up first:  npm run db:backup
  Run:                                    npx tsx scripts/normalize-tile-sizes.ts
*/

const SIZES: Record<string, string> = {
  'GC-001': '300x300', 'GC-002': '300x300', 'GC-003': '300x300', 'GC-004': '75x300', 'GC-005': '300x600',
  'MO-001': '300x300', 'MO-002': '300x300', 'MO-003': '300x300', 'MO-004': '300x300',
  'MS-001': '600x600', 'MS-002': '300x300', 'MS-003': '300x900', 'MS-004': '600x600',
  'TC-001': '300x300', 'TC-002': '300x300',
}

const products = await client.execute('select id, code, name, size from products')
const moved = new Map<string, { from: string; to: string }>()
for (const row of products.rows as unknown as { id: string; code: string; name: string; size: string }[]) {
  const to = SIZES[row.code]
  if (!to) continue
  await client.execute({
    sql: 'update products set size = ?, sizes = ?, updated_at = ? where id = ?',
    args: [to, JSON.stringify([to]), new Date().toISOString(), row.id],
  })
  if (row.size !== to) moved.set(row.id, { from: row.size, to })
  console.log(`${row.code.padEnd(7)} ${row.name.padEnd(24)} ${row.size.padStart(8)} → ${to}`)
}

const designs = await client.execute('select id, items from designs')
let boards = 0
for (const row of designs.rows as unknown as { id: string; items: string }[]) {
  let items: { productId?: string; size?: string }[]
  try { items = JSON.parse(row.items) } catch { continue }
  let changed = false
  for (const it of items) {
    const m = it.productId ? moved.get(it.productId) : undefined
    if (m && it.size === m.from) { it.size = m.to; changed = true }
  }
  if (changed) {
    await client.execute({ sql: 'update designs set items = ? where id = ?', args: [JSON.stringify(items), row.id] })
    boards++
  }
}
console.log(`\n${moved.size} tile sizes changed; ${boards} saved board(s) followed them.`)
process.exit(0)
