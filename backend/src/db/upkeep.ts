import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { db } from './client.js'
import { counters, designs, users } from './schema.js'

/*
  ONE-OFF TIDYING, run at every boot and harmless to repeat.

  · Requests to join are gone: accounts are made by an Admin, so any request
    still waiting from the old sign-up flow is cleared rather than left as an
    account nobody can use.
  · Every moodboard has a number. Boards made before numbering existed get
    theirs in the order they were made.
*/

export async function clearPendingRequests(): Promise<number> {
  const result = await db.delete(users).where(eq(users.status, 'pending'))
  return result.rowsAffected ?? 0
}

export async function numberMoodboards(): Promise<number> {
  const unnumbered = await db.select({ id: designs.id }).from(designs)
    .where(and(eq(designs.kind, 'moodboard'), isNull(designs.number)))
    .orderBy(asc(designs.createdAt), asc(designs.id))
  if (unnumbered.length === 0) return 0
  for (const row of unnumbered) {
    await db.update(designs).set({ number: await nextMoodboardNumber() }).where(eq(designs.id, row.id))
  }
  return unnumbered.length
}

/*
  The number the next moodboard gets: one after the highest EVER given — kept
  in `counters`, so a deleted board's number is never handed out again. (The
  boards' own highest counts too, for numbers given before the counter.)
*/
export async function nextMoodboardNumber(): Promise<number> {
  const [row] = await db.select({ n: sql<number | null>`max(${designs.number})` }).from(designs)
    .where(eq(designs.kind, 'moodboard'))
  const [counter] = await db.select().from(counters).where(eq(counters.name, 'moodboard')).limit(1)
  const next = Math.max(row?.n ?? 0, counter?.value ?? 0) + 1
  await db.insert(counters).values({ name: 'moodboard', value: next })
    .onConflictDoUpdate({ target: counters.name, set: { value: next } })
  return next
}

/** "MB-007" — how a moodboard's number is written everywhere. */
export const moodboardCode = (n: number | null | undefined) =>
  n ? `TT-MB-${String(n).padStart(3, '0')}` : ''
