import { client } from '../src/db/client.js'

/*
  "Tiles used" for TTMockup mockups — one join table, the same shape as
  video_products. Written out rather than pushed, like the migrations before
  it; re-running is harmless.
*/
const statements = [
  `CREATE TABLE IF NOT EXISTS room_products (
     room_id text NOT NULL REFERENCES rooms(id) ON DELETE cascade,
     product_id text NOT NULL REFERENCES products(id) ON DELETE cascade,
     position integer DEFAULT 0 NOT NULL,
     PRIMARY KEY (room_id, product_id)
   )`,
  'CREATE INDEX IF NOT EXISTS room_products_product_idx ON room_products (product_id)',
]

for (const sql of statements) {
  await client.execute(sql)
  console.log('ok   ', (sql.split('\n')[0] ?? sql).trim())
}
const cols = await client.execute('PRAGMA table_info(room_products)')
console.log('room_products columns:', cols.rows.map((r) => String(r.name)).join(', '))
