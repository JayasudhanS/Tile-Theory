import { db, users } from './client.js'

/*
  Is the database set up?

  A new deployment's database is empty until `npm run db:migrate` has run. The
  first query the server makes would then die with "no such table: users" — true,
  and no help to whoever is staring at the console. This asks the one question
  first, and answers it in words.
*/
export async function assertSchemaReady(): Promise<void> {
  try {
    await db.select({ id: users.id }).from(users).limit(1)
  } catch (err) {
    if (/no such (table|column)/i.test(String(err))) {
      console.error(
        '\nThe database has not been set up, or is out of date:\n  ' + String((err as Error).message ?? err) +
        '\n\nFor a new database run:  npm run db:migrate\n',
      )
      process.exit(1)
    }
    throw err
  }
}
