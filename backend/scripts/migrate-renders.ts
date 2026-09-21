import { client } from '../src/db/client.js'

/*
  TT Moodboards: the renders table (drafts and Rendered Mockups). Written out
  rather than pushed, like the migrations before it; re-running is harmless.
*/
const statements = [
  `CREATE TABLE IF NOT EXISTS renders (
     id text PRIMARY KEY NOT NULL,
     source text NOT NULL,
     status text DEFAULT 'draft' NOT NULL,
     image_key text NOT NULL,
     room_image_key text,
     name text DEFAULT '' NOT NULL,
     description text DEFAULT '' NOT NULL,
     product_ids text DEFAULT '[]' NOT NULL,
     placements text DEFAULT '[]' NOT NULL,
     board_id text,
     provider text DEFAULT '' NOT NULL,
     created_by text,
     created_at text NOT NULL,
     updated_at text NOT NULL
   )`,
  'CREATE INDEX IF NOT EXISTS renders_status_idx ON renders (status, created_at)',
]

for (const sql of statements) {
  await client.execute(sql)
  console.log('ok   ', (sql.split('\n')[0] ?? sql).trim())
}
const cols = await client.execute('PRAGMA table_info(renders)')
console.log('renders columns:', cols.rows.map((r) => String(r.name)).join(', '))
