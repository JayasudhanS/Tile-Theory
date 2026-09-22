import { client } from '../src/db/client.js'

/*
  The Product Portfolio migration, written out rather than pushed.

  `drizzle-kit push` cannot tell a dropped column from a renamed one and asks
  interactively — answering "rename" here would have turned every tile's
  surface into its size list. These statements say exactly what happens.
*/
const statements = [
  /* The index named the column that is going. */
  'DROP INDEX IF EXISTS products_facets_idx',
  "ALTER TABLE products ADD COLUMN sizes text DEFAULT '[]' NOT NULL",
  'ALTER TABLE products DROP COLUMN surface',
  'CREATE INDEX IF NOT EXISTS products_facets_idx ON products (colour, finish, size)',
  `CREATE TABLE IF NOT EXISTS product_images (
     id text PRIMARY KEY NOT NULL,
     product_id text NOT NULL REFERENCES products(id) ON DELETE cascade,
     storage_key text NOT NULL,
     sort_order integer DEFAULT 0 NOT NULL,
     created_at text NOT NULL
   )`,
  'CREATE INDEX IF NOT EXISTS product_images_product_idx ON product_images (product_id, sort_order)',
  /* Every tile is made in at least the format it is, so say so. */
  `UPDATE products SET sizes = json_array(size) WHERE sizes = '[]' OR sizes IS NULL`,
]

/** Enough of a statement to recognise it in the log. */
const firstLine = (sql: string) => (sql.split('\n')[0] ?? sql).trim().slice(0, 70)

for (const sql of statements) {
  try {
    await client.execute(sql)
    console.log('ok   ', firstLine(sql))
  } catch (err) {
    const message = String((err as Error).message)
    /* Re-running must be safe: a column already added or already dropped is
       the desired state, not a failure. */
    if (/duplicate column|no such column|already exists/i.test(message)) {
      console.log('skip ', firstLine(sql), '—', message.slice(0, 60))
      continue
    }
    throw err
  }
}

const cols = await client.execute('PRAGMA table_info(products)')
console.log('products columns:', cols.rows.map((r) => String(r.name)).join(', '))
const imgs = await client.execute('SELECT count(*) n FROM product_images')
console.log('product_images rows:', imgs.rows[0]?.n)
const sample = await client.execute('SELECT id, size, sizes FROM products LIMIT 3')
console.log('sizes backfill:', JSON.stringify(sample.rows))
