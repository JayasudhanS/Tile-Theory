import { client } from '../src/db/client.js'

/*
  The customer's phone number and address, typed by the salesperson before the
  PDF is made, are kept on the share beside the customer's name.

  Written out rather than pushed, like the migrations before it; re-running is
  harmless. (drizzle/0006_share_client_contact.sql is the same change, for a
  database built from the migrations.)
*/
const columns = await client.execute('PRAGMA table_info(shares)')
for (const name of ['client_phone', 'client_address']) {
  if (columns.rows.some((r) => String(r.name) === name)) {
    console.log(`ok    shares.${name} already exists`)
  } else {
    await client.execute(`ALTER TABLE shares ADD COLUMN ${name} text DEFAULT '' NOT NULL`)
    console.log(`ok    shares.${name} added`)
  }
}
