import { client } from '../src/db/client.js'

/*
  Activity history, product availability, and account requests. Written out
  rather than pushed, like the migrations before it; re-running is harmless.
*/
const statements = [
  "ALTER TABLE products ADD COLUMN availability text DEFAULT '' NOT NULL",
  "ALTER TABLE products ADD COLUMN availability_note text DEFAULT '' NOT NULL",
  /* Every existing account is already in use, so it is active. */
  "ALTER TABLE users ADD COLUMN status text DEFAULT 'active' NOT NULL",
  `CREATE TABLE IF NOT EXISTS activity (
     id text PRIMARY KEY NOT NULL,
     at text NOT NULL,
     actor_id text,
     actor_name text DEFAULT '' NOT NULL,
     actor_role text DEFAULT '' NOT NULL,
     action text NOT NULL,
     entity_type text NOT NULL,
     entity_id text DEFAULT '' NOT NULL,
     entity_name text DEFAULT '' NOT NULL,
     reason text DEFAULT '' NOT NULL,
     changes text DEFAULT '{}' NOT NULL
   )`,
  'CREATE INDEX IF NOT EXISTS activity_at_idx ON activity (at)',
  'CREATE INDEX IF NOT EXISTS activity_actor_idx ON activity (actor_id, at)',
  'CREATE INDEX IF NOT EXISTS activity_entity_idx ON activity (entity_type, entity_id)',
]

for (const sql of statements) {
  try {
    await client.execute(sql)
    console.log('ok   ', (sql.split('\n')[0] ?? sql).trim().slice(0, 80))
  } catch (err) {
    const message = String((err as Error).message)
    if (/duplicate column|already exists/i.test(message)) {
      console.log('skip ', (sql.split('\n')[0] ?? sql).trim().slice(0, 80))
      continue
    }
    throw err
  }
}
const u = await client.execute('SELECT status, count(*) n FROM users GROUP BY status')
console.log('users by status:', JSON.stringify(u.rows))
