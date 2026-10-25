import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { ROOT, DATABASE_URL } from '../src/config.js'
import { db } from '../src/db/client.js'

/*
  Sets up, or brings up to date, the database named by DATABASE_URL, from the
  versioned SQL files in backend/drizzle.

    npm run db:migrate

  This is how a NEW database (a deployment's first one) gets its tables. Each
  file is applied once, in order, inside a transaction, and the ones already
  applied are remembered — so running it again does nothing, and a failed
  migration leaves the database as it was.

  What it will not do is touch a database that was built with `db:push`. That
  database already has the tables but no record of how it got them, and running
  the first migration over it would fail on "table already exists". It stops
  and says so rather than guessing. Back up first, and see README → Database.

  Changing the schema later:
    1. edit src/db/schema.ts
    2. npm run db:generate          writes the next SQL file into drizzle/
    3. read it — look for DROP and for NOT NULL columns added without a default
    4. commit it, and run npm run db:migrate on each environment
*/

const target = DATABASE_URL.startsWith('file:')
  ? DATABASE_URL
  /* Never print a token or a password that is part of the address. */
  : DATABASE_URL.replace(/\/\/[^@/]*@/, '//')
console.log(`Database: ${target}`)

const tables = new Set(
  ((await db.all(sql`select name from sqlite_master where type = 'table'`)) as { name: string }[]).map((r) => r.name),
)

if (tables.has('users') && !tables.has('__drizzle_migrations')) {
  console.error(
    '\nThis database already has its tables but no migration history — it was built with `db:push`.\n' +
    'Migrations are for new databases. Nothing was changed.\n\n' +
    '  · A deployment\'s first database: point DATABASE_URL at an empty one and run this again.\n' +
    '  · A database you already use: keep using `npm run db:push`, and take a backup first.\n',
  )
  process.exit(1)
}

await migrate(db, { migrationsFolder: join(ROOT, 'drizzle') })

const after = (await db.all(sql`select count(*) as n from sqlite_master where type = 'table' and name not like '\\_\\_%' escape '\\'`)) as { n: number }[]
console.log(`Up to date — ${after[0]?.n ?? '?'} tables.`)
process.exit(0)
