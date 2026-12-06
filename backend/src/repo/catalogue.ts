import { createHash } from 'node:crypto'
import { eq, and, inArray, asc, sql, desc } from 'drizzle-orm'
import { db } from '../db/client.js'
import {
  collections, products, productImages, catalogues, catalogueProducts,
  videos, videoProducts, rooms, roomProducts, designs,
} from '../db/schema.js'

/*
  The catalogue read layer.

  Everything above this file talks in the API's shapes, not in table rows. That
  is deliberate: the wire format is a contract the iPad already depends on, so
  moving from hardcoded generators to SQL had to be invisible to it. The mapping
  functions below are where that promise is kept — if a column is renamed, only
  this file changes.
*/

/* ---------------------------------------------------------------- shapes */

export interface ApiProduct {
  id: string; name: string; code: string; collectionId: string
  /** Who makes it, where it may be laid, and whether the face repeats. */
  brand: string; category: string; pattern: string
  type: string; finish: string; colour: string
  size: string; thickness: string; description: string
  /** Every format it is made in, and its other photographs in order. */
  sizes: string[]; finishes: string[]; images: string[]
  variantGroup?: string; status: 'published' | 'draft'
  imageKey?: string | null; textureKey?: string | null; applicationKey?: string | null
  price?: number | null; priceUnit?: string
  /** '' until an admin says; in-stock · low-stock · out-of-stock · made-to-order. */
  availability: string; availabilityNote: string
  /** 'single': the photo is one tile; 'laid': it shows several tiles laid. */
  faceShows: 'single' | 'laid'
}

export interface ApiCollection {
  id: string; name: string; story: string; sizes: string[]
}

export interface ApiCatalogue {
  id: string; title: string; kind: 'collection' | 'full'
  collectionId: string | null; productIds: string[]
  /* A real uploaded brochure. Null means generate one from catalogue data. */
  fileKey?: string | null
}

export interface ApiVideo {
  id: string; title: string; durationLabel: string; file: string
  collectionId: string | null; productIds: string[]
}

/** A TTMockup mockup: one picture of a finished room. */
export interface ApiRoom {
  id: string; name: string; category: string; description: string
  /** The mockup picture — flat, framed like a photograph. */
  renderKey?: string | null
  /** An optional 360° equirectangular for the panorama viewer. */
  panoKey?: string | null
  /** The tiles used in it, in the admin's order. */
  productIds: string[]
}

export interface ApiDesign {
  id: string; kind: 'moodboard' | 'freestyle'; name: string; items: unknown[]
  /** A moodboard's number — shown as MB-007. */
  number: number | null
  /** 'seed' ships with the app; 'owner' was made in a showroom. */
  origin: 'seed' | 'owner'
}

/* ---------------------------------------------------------------- mappers */

const toProduct = (r: typeof products.$inferSelect, images: string[] = []): ApiProduct => ({
  id: r.id, name: r.name, code: r.code, collectionId: r.collectionId,
  brand: r.brand, category: r.category, pattern: r.pattern,
  type: r.type, finish: r.finish, colour: r.colour,
  size: r.size, thickness: r.thickness, description: r.description,
  /* A tile made in one format still answers "which sizes?" truthfully, and
     the same goes for the one face it comes in. */
  sizes: r.sizes.length > 0 ? r.sizes : [r.size],
  finishes: r.finishes.length > 0 ? r.finishes : (r.finish ? [r.finish] : []),
  images,
  ...(r.variantGroup ? { variantGroup: r.variantGroup } : {}),
  status: r.status,
  imageKey: r.imageKey, textureKey: r.textureKey, applicationKey: r.applicationKey,
  price: r.price, priceUnit: r.priceUnit,
  availability: r.availability, availabilityNote: r.availabilityNote,
  faceShows: r.faceShows,
})

const toCollection = (r: typeof collections.$inferSelect): ApiCollection => ({
  id: r.id, name: r.name, story: r.story, sizes: r.sizes,
})

const toRoom = (r: typeof rooms.$inferSelect, productIds: string[] = []): ApiRoom => ({
  id: r.id, name: r.name, category: r.category, description: r.description,
  renderKey: r.renderKey, panoKey: r.panoKey, productIds,
})

/* ---------------------------------------------------------------- reads */

/** Everything the iPad needs to run offline, in one payload. */
export async function getFullCatalogue() {
  const [prodRows, imageRows, collRows, catRows, catJoin, vidRows, vidJoin,
         roomRows, roomJoin, boardRows] = await Promise.all([
    db.select().from(products).orderBy(asc(products.sortOrder)),
    db.select().from(productImages).orderBy(asc(productImages.sortOrder)),
    db.select().from(collections).orderBy(asc(collections.sortOrder)),
    db.select().from(catalogues).orderBy(asc(catalogues.sortOrder)),
    db.select().from(catalogueProducts).orderBy(asc(catalogueProducts.position)),
    db.select().from(videos).orderBy(asc(videos.sortOrder)),
    db.select().from(videoProducts).orderBy(asc(videoProducts.position)),
    db.select().from(rooms).orderBy(asc(rooms.sortOrder)),
    db.select().from(roomProducts).orderBy(asc(roomProducts.position)),
    /* Newest number first — the board just made is the one being talked about. */
    db.select().from(designs).where(eq(designs.kind, 'moodboard')).orderBy(desc(designs.number)),
  ])

  const group = <T, K extends string>(rows: T[], key: (r: T) => K, val: (r: T) => string) => {
    const out: Record<string, string[]> = {}
    for (const r of rows) (out[key(r)] ??= []).push(val(r))
    return out
  }
  const catProductIds = group(catJoin, (r) => r.catalogueId, (r) => r.productId)
  const vidProductIds = group(vidJoin, (r) => r.videoId, (r) => r.productId)

  /* Drafts never reach the client-facing app (spec §13a rule 4). */
  const galleryByProduct: Record<string, string[]> = {}
  for (const img of imageRows) (galleryByProduct[img.productId] ??= []).push(img.storageKey)
  const publishedProducts = prodRows.filter((p) => p.status === 'published')
    .map((p) => toProduct(p, galleryByProduct[p.id] ?? []))

  /* A hidden tile is hidden here too — drafts never reach the showroom. */
  const published = new Set(publishedProducts.map((p) => p.id))
  const roomProductIds = group(roomJoin.filter((j) => published.has(j.productId)), (r) => r.roomId, (r) => r.productId)
  const roomList = roomRows.map((r) => toRoom(r, roomProductIds[r.id] ?? []))

  return {
    products: publishedProducts,
    collections: collRows.map(toCollection),
    catalogues: catRows.map((c): ApiCatalogue => ({
      id: c.id, title: c.title, kind: c.kind,
      collectionId: c.collectionId, fileKey: c.fileKey,
      productIds: catProductIds[c.id] ?? [],
    })),
    videos: vidRows.map((v): ApiVideo => ({
      id: v.id, title: v.title, durationLabel: v.durationLabel,
      file: v.fileKey, collectionId: v.collectionId,
      productIds: vidProductIds[v.id] ?? [],
    })),
    rooms: roomList,
    moodboards: boardRows.map((b): ApiDesign => ({
      id: b.id, kind: b.kind, name: b.name, number: b.number ?? null, items: b.items, origin: b.origin,
    })),
  }
}

/*
  The gallery keys for a set of products, in the admin's order.

  Read alongside every product read rather than lazily per product: a PDF of
  forty tiles would otherwise be forty extra queries, and a product whose
  photographs are missing from one screen but present on another is the kind of
  difference nobody can explain later.
*/
async function imagesFor(productIds: string[]): Promise<Record<string, string[]>> {
  if (productIds.length === 0) return {}
  const rows = await db.select().from(productImages)
    .where(inArray(productImages.productId, productIds))
    .orderBy(asc(productImages.sortOrder))
  const out: Record<string, string[]> = {}
  for (const r of rows) (out[r.productId] ??= []).push(r.storageKey)
  return out
}

export async function getProduct(id: string): Promise<ApiProduct | undefined> {
  const [row] = await db.select().from(products).where(eq(products.id, id)).limit(1)
  if (!row) return undefined
  const images = await imagesFor([id])
  return toProduct(row, images[id] ?? [])
}

export async function getProducts(ids: string[]): Promise<ApiProduct[]> {
  if (ids.length === 0) return []
  const rows = await db.select().from(products).where(inArray(products.id, ids))
  const images = await imagesFor(rows.map((r) => r.id))
  const byId = new Map(rows.map((r) => [r.id, toProduct(r, images[r.id] ?? [])]))
  /* Preserve the caller's order — PDFs and pages depend on it. */
  return ids.map((id) => byId.get(id)).filter(Boolean) as ApiProduct[]
}

export async function getCollection(id: string): Promise<ApiCollection | undefined> {
  const [row] = await db.select().from(collections).where(eq(collections.id, id)).limit(1)
  return row ? toCollection(row) : undefined
}

export async function productsInCollection(collectionId: string): Promise<ApiProduct[]> {
  const rows = await db.select().from(products)
    .where(and(eq(products.collectionId, collectionId), eq(products.status, 'published')))
    .orderBy(asc(products.sortOrder))
  const images = await imagesFor(rows.map((r) => r.id))
  return rows.map((r) => toProduct(r, images[r.id] ?? []))
}

export async function getCatalogue(id: string): Promise<ApiCatalogue | undefined> {
  const [row] = await db.select().from(catalogues).where(eq(catalogues.id, id)).limit(1)
  if (!row) return undefined
  const join = await db.select().from(catalogueProducts)
    .where(eq(catalogueProducts.catalogueId, id))
    .orderBy(asc(catalogueProducts.position))
  return {
    id: row.id, title: row.title, kind: row.kind,
    collectionId: row.collectionId, fileKey: row.fileKey, productIds: join.map((j) => j.productId),
  }
}

export async function getVideo(id: string): Promise<ApiVideo | undefined> {
  const [row] = await db.select().from(videos).where(eq(videos.id, id)).limit(1)
  if (!row) return undefined
  const join = await db.select().from(videoProducts)
    .where(eq(videoProducts.videoId, id)).orderBy(asc(videoProducts.position))
  return {
    id: row.id, title: row.title, durationLabel: row.durationLabel,
    file: row.fileKey, collectionId: row.collectionId,
    productIds: join.map((j) => j.productId),
  }
}

export async function getRoom(id: string): Promise<ApiRoom | undefined> {
  const [row] = await db.select().from(rooms).where(eq(rooms.id, id)).limit(1)
  if (!row) return undefined
  const join = await db.select({ productId: roomProducts.productId }).from(roomProducts)
    .where(eq(roomProducts.roomId, id)).orderBy(asc(roomProducts.position))
  return toRoom(row, join.map((j) => j.productId))
}

export async function getDesign(id: string): Promise<ApiDesign | undefined> {
  const [row] = await db.select().from(designs).where(eq(designs.id, id)).limit(1)
  return row
    ? { id: row.id, kind: row.kind, name: row.name, number: row.number ?? null, items: row.items, origin: row.origin }
    : undefined
}

export async function cataloguesForProduct(productId: string): Promise<ApiCatalogue[]> {
  const join = await db.select().from(catalogueProducts)
    .where(eq(catalogueProducts.productId, productId))
  const results = await Promise.all(join.map((j) => getCatalogue(j.catalogueId)))
  return results.filter(Boolean) as ApiCatalogue[]
}

export async function videosForProduct(productId: string): Promise<ApiVideo[]> {
  const join = await db.select().from(videoProducts)
    .where(eq(videoProducts.productId, productId))
  const results = await Promise.all(join.map((j) => getVideo(j.videoId)))
  return results.filter(Boolean) as ApiVideo[]
}

/*
  A fingerprint of the catalogue's current state.

  This exists so rendered PDFs can be cached without ever serving stale
  specifications. Any write bumps an `updated_at`, which changes this string,
  which changes every cache key derived from it — so a cached PDF is only ever
  reused while the catalogue behind it is genuinely unchanged.

  Deliberately content-derived rather than a counter: a counter would reset when
  the process restarts and could then collide with keys minted before the
  restart, which is exactly how a client ends up holding a PDF of a tile that no
  longer exists.
*/
export async function catalogueVersion(): Promise<string> {
  const [row] = await db.select({
    v: sql<string>`
      (select coalesce(max(updated_at), '') from products) || '|' ||
      (select count(*) from products) || '|' ||
      (select coalesce(max(updated_at), '') from collections) || '|' ||
      (select coalesce(max(updated_at), '') from catalogues) || '|' ||
      (select count(*) from catalogue_products) || '|' ||
      (select coalesce(max(updated_at), '') from videos) || '|' ||
      (select coalesce(max(updated_at), '') from rooms) || '|' ||
      (select count(*) from rooms) || '|' ||
      (select count(*) from room_products)`,
  }).from(sql`(select 1)`)
  return createHash('sha256').update(row?.v ?? '').digest('hex').slice(0, 16)
}

/** Admin-facing counts: drafts and missing assets are a to-do list (spec §13a). */
export async function catalogueStats() {
  const [row] = await db.select({
    published: sql<number>`sum(case when status = 'published' then 1 else 0 end)`,
    drafts: sql<number>`sum(case when status = 'draft' then 1 else 0 end)`,
    missingTextures: sql<number>`sum(case when texture_key is null then 1 else 0 end)`,
  }).from(products)
  return {
    published: row?.published ?? 0,
    drafts: row?.drafts ?? 0,
    missingTextures: row?.missingTextures ?? 0,
  }
}
