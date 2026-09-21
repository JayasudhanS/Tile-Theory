import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DATABASE_URL, DATABASE_AUTH_TOKEN } from '../config.js'
import * as schema from './schema.js'

/*
  One database handle for the process.

  libsql speaks to a local SQLite file today and to a hosted Turso database by
  changing DATABASE_URL alone — no driver swap, no code change. If this ever
  outgrows SQLite, Drizzle's Postgres dialect is a schema-file change rather
  than a rewrite of every query.
*/

if (DATABASE_URL.startsWith('file:')) {
  mkdirSync(dirname(DATABASE_URL.slice('file:'.length)), { recursive: true })
}

const client = createClient({
  url: DATABASE_URL,
  ...(DATABASE_AUTH_TOKEN ? { authToken: DATABASE_AUTH_TOKEN } : {}),
})

/* Foreign keys are off by default in SQLite; the schema relies on them. */
await client.execute('PRAGMA foreign_keys = ON')

export const db = drizzle(client, { schema })
export { client }
export * from './schema.js'
