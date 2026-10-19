import { client } from '../src/db/client.js'

/*
  "Also available in" covers FINISHES as well as sizes.

  A tile is rarely sold in one face any more than in one format — the same
  body comes matt, glossy and carved — and a showroom should no more invent a
  product per finish than it does per size. `finishes` is every face the tile
  is made in; the row's own `finish` is always among them, exactly as `size`
  is always among `sizes`.

  Written out rather than pushed, like the migrations before it; re-running is
  harmless, and every existing tile starts with just its own finish.
*/
const columns = await client.execute('PRAGMA table_info(products)')
const has = columns.rows.some((r) => String(r.name) === 'finishes')

if (has) {
  console.log('ok    products.finishes already exists')
} else {
  await client.execute(`ALTER TABLE products ADD COLUMN finishes text DEFAULT '[]' NOT NULL`)
  console.log('ok    products.finishes added')
}

/* Backfill: a tile with no list of faces is made in the one it has. */
const filled = await client.execute(`
  UPDATE products
     SET finishes = json_array(finish)
   WHERE (finishes IS NULL OR finishes = '[]' OR finishes = '')
     AND finish <> ''
`)
console.log('ok    backfilled', filled.rowsAffected, 'tile(s) with their own finish')

const after = await client.execute('PRAGMA table_info(products)')
console.log('products columns:', after.rows.map((r) => String(r.name)).join(', '))
