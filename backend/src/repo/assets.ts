import { randomUUID } from 'node:crypto'
import { eq, desc, sql, asc } from 'drizzle-orm'
import { db } from '../db/client.js'
import { assets, products, productImages, rooms, roomProducts, renders, catalogues, videos, showroomRooms } from '../db/schema.js'
import { storage } from '../storage/index.js'
import type { ProcessedAsset, AssetKind } from '../assets/images.js'

/*
  The asset index.

  Bytes live in storage; this table records what they are and what they belong
  to. Keeping the index in the database rather than inferring it from the
  filesystem is what lets the storage driver change without a migration.
*/

const now = () => new Date().toISOString()

export async function recordAsset(
  processed: ProcessedAsset, kind: AssetKind, originalName: string,
) {
  const row = {
    id: randomUUID(),
    kind: kind as typeof assets.$inferInsert.kind,
    storageKey: processed.storageKey,
    mime: processed.mime,
    bytes: processed.bytes,
    width: processed.width,
    height: processed.height,
    originalName: originalName.slice(0, 200),
    createdAt: now(),
  }
  await db.insert(assets).values(row)
  return row
}

export async function getAsset(id: string) {
  const [row] = await db.select().from(assets).where(eq(assets.id, id)).limit(1)
  return row
}

export async function listAssets(kind?: AssetKind, limit = 100) {
  const q = db.select().from(assets).orderBy(desc(assets.createdAt)).limit(limit)
  return kind ? q.where(eq(assets.kind, kind as never)) : q
}

/* ---- attaching an asset to the thing it depicts ---- */

export async function attachProductImage(productId: string, storageKey: string | null) {
  const result = await db.update(products)
    .set({ imageKey: storageKey, updatedAt: now() })
    .where(eq(products.id, productId))
  return (result.rowsAffected ?? 0) > 0
}

export async function attachProductTexture(productId: string, storageKey: string | null) {
  const result = await db.update(products)
    .set({ textureKey: storageKey, updatedAt: now() })
    .where(eq(products.id, productId))
  return (result.rowsAffected ?? 0) > 0
}

/** The material installed in a space — the portfolio's "In a room". */
export async function attachProductApplication(productId: string, storageKey: string | null) {
  const result = await db.update(products)
    .set({ applicationKey: storageKey, updatedAt: now() })
    .where(eq(products.id, productId))
  return (result.rowsAffected ?? 0) > 0
}

export async function findAssetByKey(storageKey: string) {
  const [row] = await db.select().from(assets).where(eq(assets.storageKey, storageKey)).limit(1)
  return row
}

/*
  Is this upload the KIND this slot takes? Returns a message to show, or null.
  Kept in the repo and free of HTTP types; the route decides the status code.
*/
export async function kindProblem(
  storageKey: string, expected: AssetKind, wrongKindMessage: string,
): Promise<string | null> {
  const asset = await findAssetByKey(storageKey)
  if (!asset) return 'That upload could not be found. Upload the file again.'
  return asset.kind === expected ? null : wrongKindMessage
}

/*
  A mockup's pictures belong to it alone, so replacing or removing one deletes
  the file it held. Otherwise every replaced picture would stay in the bucket
  with nothing listing it and no way to remove it. deleteAsset still refuses a
  file anything else points at.
*/
async function swapRoomPicture(roomId: string, column: 'renderKey' | 'panoKey', storageKey: string | null) {
  const [before] = await db.select({ key: rooms[column] }).from(rooms).where(eq(rooms.id, roomId)).limit(1)
  if (!before) return false
  await db.update(rooms)
    .set({ [column]: storageKey, updatedAt: now() })
    .where(eq(rooms.id, roomId))
  if (before.key && before.key !== storageKey) await deleteAssetByKey(before.key)
  return true
}

export const attachRoomRender = (roomId: string, storageKey: string | null) =>
  swapRoomPicture(roomId, 'renderKey', storageKey)

export const attachRoomPano = (roomId: string, storageKey: string | null) =>
  swapRoomPicture(roomId, 'panoKey', storageKey)

/** Deletes the asset behind a key, if there is one and nothing uses it. */
export async function deleteAssetByKey(storageKey: string): Promise<boolean> {
  const asset = await findAssetByKey(storageKey)
  return asset ? (await deleteAsset(asset.id)) === 'deleted' : false
}

/*
  Deletes the index row and the bytes behind it.

  Refuses while anything still points at the key — an asset detached from its
  product is recoverable; one deleted out from under a live product leaves a
  gap on the wall with no way to tell what used to be there.
*/
export async function deleteAsset(id: string): Promise<'deleted' | 'in-use' | 'missing'> {
  const asset = await getAsset(id)
  if (!asset) return 'missing'

  const [used] = await db.select({ n: sql<number>`count(*)` }).from(products)
    /* application_key belongs here too. Every column that can hold a key has
       to be in this list, or the asset behind it can be deleted while a screen
       is still serving it — the exact failure brochures and videos had. */
    .where(sql`image_key = ${asset.storageKey}
               or texture_key = ${asset.storageKey}
               or application_key = ${asset.storageKey}`)
  /* A photograph in a tile's gallery is as much in use as its main photo —
     deleting one would leave a gap in the portfolio's stack. */
  const [usedGallery] = await db.select({ n: sql<number>`count(*)` }).from(productImages)
    .where(eq(productImages.storageKey, asset.storageKey))
  /* BOTH mockup columns. Every column that can hold a key has to be in this
     list — a picture TTMockup is showing could otherwise be deleted out from
     under it, which is the exact failure brochures and videos had. */
  const [usedRoom] = await db.select({ n: sql<number>`count(*)` }).from(rooms)
    .where(sql`pano_key = ${asset.storageKey} or render_key = ${asset.storageKey}`)

  /*
    Brochures and videos were missing from this check entirely, so an asset a
    LIVE brochure was serving could be deleted out from under it. The catalogue
    then silently fell back to the generated PDF and the video to "asset
    pending" — a degradation nobody asked for and nothing reported.
  */
  /* A kept mockup's picture, and the room photo Try IVA Custom made it from. */
  const [usedRender] = await db.select({ n: sql<number>`count(*)` }).from(renders)
    .where(sql`image_key = ${asset.storageKey} or room_image_key = ${asset.storageKey}`)
  /* A room standing in TT Virtual Showroom: its picture and its 360°. */
  const [usedShowroom] = await db.select({ n: sql<number>`count(*)` }).from(showroomRooms)
    .where(sql`image_key = ${asset.storageKey} or pano_key = ${asset.storageKey}`)
  const [usedCatalogue] = await db.select({ n: sql<number>`count(*)` }).from(catalogues)
    .where(eq(catalogues.fileKey, asset.storageKey))
  const [usedVideo] = await db.select({ n: sql<number>`count(*)` }).from(videos)
    .where(eq(videos.fileKey, asset.storageKey))

  const references = (used?.n ?? 0) + (usedGallery?.n ?? 0) + (usedRoom?.n ?? 0)
    + (usedRender?.n ?? 0) + (usedShowroom?.n ?? 0) + (usedCatalogue?.n ?? 0) + (usedVideo?.n ?? 0)
  if (references > 0) return 'in-use'

  /*
    Remove every variant, then the index row.

    The document names matter: a brochure or a video is stored as `file.pdf` /
    `file.mp4` / `file.webm`, none of which appeared in this list. Their rows
    were deleted and their bytes left on disk permanently — an invisible leak,
    because nothing referenced them any more and nothing listed them either.
  */
  const VARIANTS = [
    'full.webp', 'card.webp', 'thumb.webp', 'preview.webp', 'hd.webp',
    'file.pdf', 'file.mp4', 'file.webm',
  ]
  const keys = VARIANTS.map((suffix) => `${asset.storageKey}/${suffix}`)

  /*
    One batched call where the driver supports it. On disk the difference is
    nothing; against a bucket it is eight network round trips collapsed into
    one, and S3 batch delete does not complain about keys that were never
    there — which is exactly what is wanted, since this list is deliberately
    broader than any single asset uses.
  */
  if (storage.deleteMany) {
    await storage.deleteMany(keys)
  } else {
    for (const key of keys) await storage.delete(key)
  }
  await db.delete(assets).where(eq(assets.id, id))
  return 'deleted'
}

/** How much real photography is still missing — the admin's to-do list (spec §29). */
export async function assetCoverage() {
  const [p] = await db.select({
    total: sql<number>`count(*)`,
    withImage: sql<number>`sum(case when image_key is not null then 1 else 0 end)`,
    withTexture: sql<number>`sum(case when texture_key is not null then 1 else 0 end)`,
  }).from(products)
  const [r] = await db.select({
    total: sql<number>`count(*)`,
    withPano: sql<number>`sum(case when pano_key is not null then 1 else 0 end)`,
    withRender: sql<number>`sum(case when render_key is not null then 1 else 0 end)`,
  }).from(rooms)

  return {
    products: { total: p?.total ?? 0, images: p?.withImage ?? 0, textures: p?.withTexture ?? 0 },
    rooms: { total: r?.total ?? 0, panoramas: r?.withPano ?? 0, renders: r?.withRender ?? 0 },
  }
}

/*
  Attaching a document.

  Catalogues and videos carry a single fileKey. Note the asymmetry the schema
  already encodes: catalogues.file_key is NULLABLE — detaching one restores the
  generated brochure, which is a real fallback — whereas videos.file_key is NOT
  NULL, because a video with no footage has nothing to fall back to. Detaching
  a video therefore stores an empty string, which the serving route already
  treats as "asset pending" and renders as the panel naming the file to supply.
*/
export async function attachCatalogueFile(catalogueId: string, storageKey: string | null) {
  const result = await db.update(catalogues)
    .set({ fileKey: storageKey, updatedAt: now() })
    .where(eq(catalogues.id, catalogueId))
  return (result.rowsAffected ?? 0) > 0
}

export async function attachVideoFile(videoId: string, storageKey: string | null) {
  const result = await db.update(videos)
    .set({ fileKey: storageKey ?? '', updatedAt: now() })
    .where(eq(videos.id, videoId))
  return (result.rowsAffected ?? 0) > 0
}

/*
  What is attached where, for the admin screens.

  Returns the things that CAN take an asset alongside whether they currently
  have one, so a screen can render a checklist without four separate calls and
  without the frontend inferring anything the database already knows.
*/
export async function assetTargets() {
  const [roomRows, roomJoin, catRows, vidRows] = await Promise.all([
    /* The words as well as the pictures, so the TTMockup screen can edit a
       mockup without a second call. */
    db.select({
      id: rooms.id, name: rooms.name, panoKey: rooms.panoKey, renderKey: rooms.renderKey,
      category: rooms.category, description: rooms.description,
    }).from(rooms).orderBy(asc(rooms.sortOrder)),
    db.select().from(roomProducts).orderBy(asc(roomProducts.position)),
    db.select({ id: catalogues.id, title: catalogues.title, kind: catalogues.kind, fileKey: catalogues.fileKey })
      .from(catalogues).orderBy(asc(catalogues.sortOrder)),
    db.select({ id: videos.id, title: videos.title, fileKey: videos.fileKey })
      .from(videos).orderBy(asc(videos.sortOrder)),
  ])

  return {
    rooms: roomRows.map((r) => ({
      ...r,
      productIds: roomJoin.filter((j) => j.roomId === r.id).map((j) => j.productId),
    })),
    catalogues: catRows,
    /*
      An uploaded video's key looks like `video/2026-08/<hex>`. A seeded one is
      a bare filename such as "terra.mp4" that has never been uploaded — the
      difference matters, because only the former should render as "attached".
    */
    videos: vidRows.map((v) => ({
      id: v.id, title: v.title,
      fileKey: v.fileKey?.startsWith('video/') ? v.fileKey : null,
      placeholder: v.fileKey && !v.fileKey.startsWith('video/') ? v.fileKey : null,
    })),
  }
}
