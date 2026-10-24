import { eq, inArray, sql } from 'drizzle-orm'
import { db } from '../db/client.js'
import {
  products, catalogueProducts, videoProducts, rooms, roomProducts, renders, designs, showroomRooms,
} from '../db/schema.js'
import * as assetsRepo from './assets.js'

/*
  DELETING A TILE DELETES EVERYTHING BUILT ON IT.

  The owner's rule: a deleted product must not live on anywhere in the app.
  So, along with the product itself (and, by foreign key, its photographs,
  its brochure and video membership and its favourites):

    · every TTMockup mockup that lists it among its tiles, with its pictures;
    · every room in TT Virtual Showroom made with it, with its pictures;
    · every Rendered Mockup (and unapproved preview) made with it;
    · every moodboard and Free Style board that has it on it — the whole
      board, not just the tile.

  Shares already sent to clients are left alone: a client's link is a record
  of what was shown to them, and its page and PDF skip a tile that no longer
  exists.

  Everything that is about to go is listed first (productUsage), so the admin
  confirming the delete is told exactly what goes with it.
*/

const onBoard = (items: unknown[] | null | undefined, id: string) =>
  (items ?? []).some((i) => (i as { kind?: string; productId?: string }).kind === 'material'
    && (i as { productId?: string }).productId === id)

export interface ProductUsage {
  catalogues: number
  videos: number
  mockups: { id: string; name: string }[]
  showroomRooms: { id: string; name: string }[]
  renders: { id: string; name: string }[]
  moodboards: { id: string; name: string; number: number | null }[]
  freestyle: { id: string; name: string }[]
}

export async function productUsage(id: string): Promise<ProductUsage> {
  const [cat] = await db.select({ n: sql<number>`count(*)` }).from(catalogueProducts).where(eq(catalogueProducts.productId, id))
  const [vid] = await db.select({ n: sql<number>`count(*)` }).from(videoProducts).where(eq(videoProducts.productId, id))
  const mockups = await db.select({ id: rooms.id, name: rooms.name }).from(rooms)
    .innerJoin(roomProducts, eq(roomProducts.roomId, rooms.id))
    .where(eq(roomProducts.productId, id))
  const studio = (await db.select().from(showroomRooms)).filter((r) => r.productIds.includes(id))
  const made = (await db.select().from(renders)).filter((r) => r.productIds.includes(id))
  const boards = (await db.select().from(designs)).filter((d) => onBoard(d.items, id))
  return {
    catalogues: cat?.n ?? 0,
    videos: vid?.n ?? 0,
    mockups,
    showroomRooms: studio.map((r) => ({ id: r.id, name: r.name })),
    renders: made.map((r) => ({ id: r.id, name: r.name || 'Unnamed mockup' })),
    moodboards: boards.filter((d) => d.kind === 'moodboard').map((d) => ({ id: d.id, name: d.name, number: d.number ?? null })),
    freestyle: boards.filter((d) => d.kind === 'freestyle').map((d) => ({ id: d.id, name: d.name })),
  }
}

/** Deletes the product and everything built on it. False if there was no such product. */
export async function deleteProductEverywhere(id: string): Promise<{ deleted: boolean; usage: ProductUsage; filesRemoved: number }> {
  const [exists] = await db.select({ id: products.id }).from(products).where(eq(products.id, id)).limit(1)
  const usage = await productUsage(id)
  if (!exists) return { deleted: false, usage, filesRemoved: 0 }

  const files: string[] = []

  /* TTMockup mockups with this tile, and their pictures. */
  const mockupIds = usage.mockups.map((m) => m.id)
  if (mockupIds.length) {
    const rows = await db.select({ renderKey: rooms.renderKey, panoKey: rooms.panoKey }).from(rooms).where(inArray(rooms.id, mockupIds))
    for (const r of rows) files.push(...[r.renderKey, r.panoKey].filter((k): k is string => Boolean(k)))
    await db.delete(rooms).where(inArray(rooms.id, mockupIds))
  }

  /* TT Virtual Showroom rooms. */
  const studioIds = usage.showroomRooms.map((r) => r.id)
  if (studioIds.length) {
    const rows = await db.select().from(showroomRooms).where(inArray(showroomRooms.id, studioIds))
    for (const r of rows) files.push(...[r.imageKey, r.panoKey].filter((k): k is string => Boolean(k)))
    await db.delete(showroomRooms).where(inArray(showroomRooms.id, studioIds))
  }

  /* Rendered Mockups and previews. The room photo of a Try IVA Custom is
     shared by every render made from it; deleteAssetByKey keeps it while
     another render still uses it. */
  const renderIds = usage.renders.map((r) => r.id)
  if (renderIds.length) {
    const rows = await db.select().from(renders).where(inArray(renders.id, renderIds))
    for (const r of rows) files.push(...[r.imageKey, r.roomImageKey].filter((k): k is string => Boolean(k)))
    await db.delete(renders).where(inArray(renders.id, renderIds))
  }

  /* Whole boards — moodboards and Free Style alike, seeded or not. */
  const boardIds = [...usage.moodboards, ...usage.freestyle].map((b) => b.id)
  if (boardIds.length) await db.delete(designs).where(inArray(designs.id, boardIds))

  await db.delete(products).where(eq(products.id, id))

  let filesRemoved = 0
  for (const key of new Set(files)) {
    if (await assetsRepo.deleteAssetByKey(key)) filesRemoved++
  }
  return { deleted: true, usage, filesRemoved }
}
