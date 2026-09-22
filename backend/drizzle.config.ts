import { defineConfig } from 'drizzle-kit'
import { join, resolve } from 'node:path'

/*
  drizzle-kit loads this file through CJS, so it cannot follow the ESM ".js"
  import specifiers the rest of the backend uses. The database location is
  therefore resolved here directly rather than imported from src/config.ts —
  the two must agree, and both read DATABASE_URL first.
*/
const url = process.env.DATABASE_URL ?? `file:${join(resolve('.'), '.data', 'hybrid.db')}`

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'turso',
  dbCredentials: {
    url,
    ...(process.env.DATABASE_AUTH_TOKEN ? { authToken: process.env.DATABASE_AUTH_TOKEN } : {}),
  },
})
