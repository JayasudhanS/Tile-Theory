import { client } from '../src/db/client.js'

/*
  The display-panel tables, after iMerchandise was removed.

  Run AFTER scripts/backup-panels.ts — the rows are written to .data/ first,
  because "remove the feature" is not the same instruction as "destroy the
  data", and only one of those can be undone.
*/
for (const sql of [
  'DROP TABLE IF EXISTS panel_products',
  'DROP TABLE IF EXISTS panels',
]) {
  await client.execute(sql)
  console.log('ok  ', sql)
}

const left = await client.execute(
  "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'panel%'")
console.log('panel tables remaining:', left.rows.length)
