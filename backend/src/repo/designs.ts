import { randomBytes } from 'node:crypto'
import { eq, and, desc, inArray } from 'drizzle-orm'
import { db } from '../db/client.js'
import { designs, favourites } from '../db/schema.js'
import { nextMoodboardNumber } from '../db/upkeep.js'

/*
  The owner's own work: moodboards, Free Style designs and the visit
  shortlist.

  Until now all of this lived only in the iPad's localStorage, which meant
  clearing browser data destroyed every board the owner had ever made, no second
  device could see them, and nothing was backed up. Designing in front of the
  client is the point of DECO COVER, so that work belongs on the server.

  The iPad stays local-first — it writes locally and syncs — so a dropped
  connection never blocks the owner mid-conversation.
*/

const newId = (prefix: string) => `${prefix}-${randomBytes(5).toString('hex')}`
const now = () => new Date().toISOString()

/* ---------------------------------------------------------------- designs */

export interface DesignInput {
  id?: string
  kind: 'moodboard' | 'freestyle'
  name?: string
  items: unknown[]
  clientName?: string | null
  projectName?: string | null
}

export async function listDesigns(kind?: 'moodboard' | 'freestyle') {
  const where = kind ? eq(designs.kind, kind) : undefined
  const rows = where
    ? await db.select().from(designs).where(where).orderBy(desc(designs.updatedAt))
    : await db.select().from(designs).orderBy(desc(designs.updatedAt))
  return rows
}

/** A moodboard's number as everyone says it: TT-MB-001. */
export const moodboardCode = (n: number) => `TT-MB-${String(n).padStart(3, '0')}`

export async function getDesign(id: string) {
  const [row] = await db.select().from(designs).where(eq(designs.id, id)).limit(1)
  return row
}

/*
  Upsert rather than separate create/update: the iPad generates an id locally so
  the owner can keep working offline, then pushes the whole design when the
  connection allows. Re-sending the same design must update it, not duplicate it.
*/
export async function saveDesign(input: DesignInput) {
  const id = input.id ?? newId('d')
  const existing = await getDesign(id)
  const ts = now()

  if (existing) {
    /* Seeded boards ship with the app and are the same for every showroom;
       editing one creates an owner copy instead of overwriting the original. */
    if (existing.origin === 'seed') {
      const copyId = newId('d')
      const row = {
        id: copyId, kind: input.kind, name: input.name?.trim() || existing.name,
        /* A copy is a new board, so it is a new number. */
        number: input.kind === 'moodboard' ? await nextMoodboardNumber() : null,
        items: input.items, origin: 'owner' as const,
        clientName: input.clientName ?? null, projectName: input.projectName ?? null,
        createdAt: ts, updatedAt: ts,
      }
      await db.insert(designs).values(row)
      return row
    }
    await db.update(designs).set({
      kind: input.kind,
      name: input.name?.trim() || existing.name,
      items: input.items,
      clientName: input.clientName ?? existing.clientName,
      projectName: input.projectName ?? existing.projectName,
      updatedAt: ts,
    }).where(eq(designs.id, id))
    return (await getDesign(id))!
  }

  const number = input.kind === 'moodboard' ? await nextMoodboardNumber() : null
  const row = {
    id, kind: input.kind, name: input.name?.trim() || (number ? moodboardCode(number) : 'Untitled'),
    number,
    items: input.items, origin: 'owner' as const,
    clientName: input.clientName ?? null, projectName: input.projectName ?? null,
    createdAt: ts, updatedAt: ts,
  }
  await db.insert(designs).values(row)
  return row
}

/** Seeded boards cannot be deleted here — they are part of the app, not the visit.
    (Deleting a tile is the one exception: see repo/productCascade.ts.) */
export async function deleteDesign(id: string): Promise<'deleted' | 'protected' | 'missing'> {
  const existing = await getDesign(id)
  if (!existing) return 'missing'
  if (existing.origin === 'seed') return 'protected'
  await db.delete(designs).where(eq(designs.id, id))
  return 'deleted'
}

/* ------------------------------------------------------------- favourites */

/*
  Per device, not per user: there are no client logins (spec §23), and two iPads
  on a showroom floor should keep separate shortlists.
*/
export async function listFavourites(deviceId: string): Promise<string[]> {
  const rows = await db.select().from(favourites)
    .where(eq(favourites.deviceId, deviceId))
    .orderBy(desc(favourites.createdAt))
  return rows.map((r) => r.productId)
}

export async function addFavourite(deviceId: string, productId: string) {
  await db.insert(favourites)
    .values({ deviceId, productId, createdAt: now() })
    .onConflictDoNothing()
}

export async function removeFavourite(deviceId: string, productId: string) {
  await db.delete(favourites)
    .where(and(eq(favourites.deviceId, deviceId), eq(favourites.productId, productId)))
}

/** Replaces the whole shortlist — how the iPad reconciles after being offline. */
export async function setFavourites(deviceId: string, productIds: string[]) {
  await db.delete(favourites).where(eq(favourites.deviceId, deviceId))
  if (productIds.length === 0) return
  const ts = now()
  const unique = [...new Set(productIds)]
  await db.insert(favourites)
    .values(unique.map((productId) => ({ deviceId, productId, createdAt: ts })))
    .onConflictDoNothing()
}

/** Drops references to products that no longer exist, so sync can't fail on them. */
export async function pruneFavourites(productIds: string[]) {
  if (productIds.length === 0) return
  await db.delete(favourites).where(inArray(favourites.productId, productIds))
}
