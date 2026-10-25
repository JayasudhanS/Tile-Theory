import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rmSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createClient, type Client } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { is } from 'drizzle-orm'
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core'
import * as schema from '../src/db/schema.js'

/*
  The versioned migrations in backend/drizzle must build EXACTLY the database
  that src/db/schema.ts describes — the tables, the columns, which of them may
  be empty, the indexes and the foreign keys.

  This is the guard against the commonest way a deployment breaks: someone edits
  the schema, the app works on their machine (where `db:push` quietly syncs it),
  and the production database — built from the migration files — never gets the
  new column. If this test fails, run `npm run db:generate` and commit the file
  it writes.
*/

const DIR = join(import.meta.dirname, '..', '.data')
const FILE = join(DIR, `migrations-check-${process.pid}.db`)
let client: Client

const tables = Object.values(schema).filter((t): t is SQLiteTable => is(t, SQLiteTable))

beforeAll(async () => {
  mkdirSync(DIR, { recursive: true })
  rmSync(FILE, { force: true })
  client = createClient({ url: `file:${FILE}` })
  await client.execute('PRAGMA foreign_keys = ON')
  await migrate(drizzle(client), { migrationsFolder: join(import.meta.dirname, '..', 'drizzle') })
})

afterAll(() => {
  client.close()
  for (const s of ['', '-wal', '-shm', '-journal']) {
    try { rmSync(FILE + s, { force: true }) } catch { /* removed by the next run's beforeAll */ }
  }
})

const rows = async (sql: string) => (await client.execute(sql)).rows.map((r) => ({ ...r })) as Record<string, unknown>[]

describe('migrations build the database the schema describes', () => {
  it('covers every table in the schema', () => {
    expect(tables.length).toBeGreaterThan(15)
  })

  it('applying them a second time changes nothing and does not fail', async () => {
    const before = (await rows(`select name from sqlite_master where type='table' order by name`)).map((r) => r.name)
    await migrate(drizzle(client), { migrationsFolder: join(import.meta.dirname, '..', 'drizzle') })
    const after = (await rows(`select name from sqlite_master where type='table' order by name`)).map((r) => r.name)
    expect(after).toEqual(before)
  })

  it.each(tables.map((t) => [getTableConfig(t).name, t] as const))('table %s matches its definition', async (name, table) => {
    const cfg = getTableConfig(table)

    const cols = await rows(`pragma table_info("${name}")`)
    expect(cols.length, `table ${name} is missing from the migrations`).toBeGreaterThan(0)
    expect(cols.map((c) => c.name).sort()).toEqual(cfg.columns.map((c) => c.name).sort())

    /* Which columns may be empty. A primary key is reported separately. */
    for (const col of cfg.columns) {
      const actual = cols.find((c) => c.name === col.name)!
      if (!col.primary) {
        expect(Boolean(actual.notnull), `${name}.${col.name} NOT NULL`).toBe(col.notNull)
      }
    }

    const indexes = (await rows(`pragma index_list("${name}")`))
      .map((i) => String(i.name)).filter((n) => !n.startsWith('sqlite_autoindex')).sort()
    /* The named indexes, plus the implicit one behind every column marked unique. */
    const expected = [
      ...cfg.indexes.map((i) => i.config.name),
      ...cfg.columns.filter((c) => c.isUnique).map((c) => c.uniqueName ?? `${name}_${c.name}_unique`),
    ].sort()
    expect(indexes).toEqual(expected)

    const fks = await rows(`pragma foreign_key_list("${name}")`)
    expect(fks.length, `${name} foreign keys`).toBe(cfg.foreignKeys.length)
  })
})
