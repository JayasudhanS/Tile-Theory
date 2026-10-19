import { randomBytes } from 'node:crypto'
import { eq, sql, asc, and, ne, inArray } from 'drizzle-orm'
import { db } from '../db/client.js'
import {
  products, productImages, collections, catalogues, catalogueProducts,
  videos, videoProducts, rooms, roomProducts,
} from '../db/schema.js'

/*
  Catalogue writes — the admin side of "one catalogue" (spec §4, §14 rule 1).

  Two rules run through this file:

  1. Facet values are NORMALISED on write. The iPanel filter rail builds itself
     from whatever values exist, so "Matt", "matt" and " Matt " would silently
     become three separate filter chips and split the range in front of a client.
     Trimming and collapsing whitespace here is what keeps the rail honest.

  2. Products are UNPUBLISHED rather than deleted. A tile that is discontinued
     must disappear from the client-facing app, but every PDF already handed to a
     client still has to resolve its specifications. Hard delete exists, refuses
     while anything references the product, and has to be asked for explicitly.
*/

const now = () => new Date().toISOString()
const newId = (prefix: string) => `${prefix}-${randomBytes(5).toString('hex')}`

/* Trim, collapse inner whitespace, and capitalise the first letter — enough to
   stop the common ways a filter value fragments, without fighting the owner
   over legitimate names. */
function normaliseFacet(value: string): string {
  const cleaned = value.trim().replace(/\s+/g, ' ')
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
}

/* Sizes are written many ways; store one. 600 x 1200 / 600X1200 → 600x1200 */
function normaliseSize(value: string): string {
  return value.trim().replace(/\s*[x×X]\s*/g, 'x')
}

export class ConflictError extends Error {}

/* ---------------------------------------------------------------- products */

export interface ProductInput {
  name: string
  code: string
  collectionId: string
  brand?: string
  category?: string
  /** 'endless' | 'random', or '' while the admin has not tagged it. */
  pattern?: string
  type: string
  finish: string
  colour: string
  size: string
  /** Every format it is made in; the row's own size is always included. */
  sizes?: string[]
  /** Every face it is made in; the row's own finish is always included. */
  finishes?: string[]
  thickness: string
  description?: string
  variantGroup?: string | null
  status?: 'published' | 'draft'
  price?: number | null
  priceUnit?: 'panel' | 'sqft' | 'sqm'
  /** '' until an admin says; see the column in db/schema.ts. */
  availability?: '' | 'in-stock' | 'low-stock' | 'out-of-stock' | 'made-to-order'
  availabilityNote?: string
}

/* Endless and random are the only two tags that mean anything downstream, so
   anything else is stored as "not tagged" rather than as a third state. */
function normalisePattern(value: string | undefined): string {
  const p = (value ?? '').trim().toLowerCase()
  return p === 'endless' || p === 'random' ? p : ''
}

function normaliseProduct(input: ProductInput) {
  return {
    name: input.name.trim(),
    code: input.code.trim().toUpperCase(),
    collectionId: input.collectionId,
    /* Falls back to the house brand rather than to an empty label: a tile with
       no brand at all is not a thing a showroom sells. */
    brand: (input.brand ?? 'Varmora').trim() || 'Varmora',
    category: normaliseFacet(input.category ?? ''),
    pattern: normalisePattern(input.pattern),
    type: normaliseFacet(input.type),
    finish: normaliseFacet(input.finish),
    colour: normaliseFacet(input.colour),
    size: normaliseSize(input.size),
    /*
      Every format the tile is made in. The row's own size is always among
      them — a tile listing "800×800" while being an 800×800 tile reads as a
      mistake — and duplicates collapse, since 600 X 1200 and 600x1200 are one
      format written two ways.
    */
    sizes: [...new Set([
      normaliseSize(input.size),
      ...(input.sizes ?? []).map(normaliseSize).filter(Boolean),
    ])],
    /* Every face, its own among them, on the same reasoning as sizes. */
    finishes: [...new Set([
      normaliseFacet(input.finish),
      ...(input.finishes ?? []).map(normaliseFacet).filter(Boolean),
    ])],
    thickness: input.thickness.trim().toLowerCase(),
    description: input.description?.trim() ?? '',
    variantGroup: input.variantGroup?.trim() || null,
    /* On update these arrive merged over the existing row, so an edit that
       does not mention the price keeps it, and an explicit null clears it. */
    price: input.price ?? null,
    priceUnit: input.priceUnit ?? 'panel',
    availability: input.availability ?? '',
    availabilityNote: input.availabilityNote?.trim().slice(0, 120) ?? '',
  }
}

/** Product codes are how the owner and the client refer to a tile aloud. */
async function assertCodeFree(code: string, exceptId?: string) {
  const clash = await db.select({ id: products.id }).from(products)
    .where(exceptId
      ? and(eq(products.code, code), ne(products.id, exceptId))
      : eq(products.code, code))
    .limit(1)
  if (clash.length > 0) {
    throw new ConflictError(`Product code ${code} is already in use.`)
  }
}

/*
  The unique index on products.code is the actual guarantee; assertCodeFree is
  only a courtesy that produces a readable message in the ordinary case. When
  two writes race, the database rejects the loser and we land here — translate
  that into the same 409 the courtesy check would have given, so a caller sees
  one consistent answer however the clash was detected.
*/
function asCodeConflict(err: unknown, code: string): never {
  const text = String((err as { message?: string })?.message ?? err)
  if (text.includes('SQLITE_CONSTRAINT') && text.includes('products_code_idx')) {
    throw new ConflictError(`Product code ${code} is already in use.`)
  }
  throw err
}

async function assertCollectionExists(collectionId: string) {
  const [row] = await db.select({ id: collections.id }).from(collections)
    .where(eq(collections.id, collectionId)).limit(1)
  if (!row) throw new ConflictError('That collection does not exist.')
}

/*
  New Tile (spec §4). Defaults to DRAFT: a product typed in mid-conversation is
  half-entered by definition, and a half-entered tile must not appear on the
  client-facing wall until someone says it is ready.
*/
export async function createProduct(input: ProductInput) {
  const values = normaliseProduct(input)
  await assertCollectionExists(values.collectionId)
  await assertCodeFree(values.code)

  const [{ maxOrder } = { maxOrder: 0 }] = await db
    .select({ maxOrder: sql<number>`coalesce(max(sort_order), 0)` }).from(products)

  const row = {
    id: newId('p'),
    ...values,
    status: input.status ?? 'draft' as const,
    imageKey: null,
    textureKey: null,
    sortOrder: maxOrder + 1,
    createdAt: now(),
    updatedAt: now(),
  }
  await db.insert(products).values(row).catch((err) => asCodeConflict(err, values.code))
  return row
}

export async function updateProduct(id: string, input: Partial<ProductInput>) {
  const [existing] = await db.select().from(products).where(eq(products.id, id)).limit(1)
  if (!existing) return undefined

  const merged = normaliseProduct({ ...existing, ...input } as ProductInput)
  if (input.collectionId) await assertCollectionExists(merged.collectionId)
  if (input.code) await assertCodeFree(merged.code, id)

  await db.update(products)
    .set({ ...merged, ...(input.status ? { status: input.status } : {}), updatedAt: now() })
    .where(eq(products.id, id))
    .catch((err) => asCodeConflict(err, merged.code))

  const [updated] = await db.select().from(products).where(eq(products.id, id)).limit(1)
  return updated
}

/* ------------------------------------------------- a tile's other photographs */

/*
  The gallery behind the portfolio's vertical stack. Ordered, because the order
  is the point: three photographs of an endless tile read as one continuous
  face only if they stay in the order the admin put them in.
*/
export async function listProductImages(productId: string) {
  return db.select().from(productImages)
    .where(eq(productImages.productId, productId))
    .orderBy(asc(productImages.sortOrder))
}

export async function addProductImage(productId: string, storageKey: string) {
  const [product] = await db.select({ id: products.id }).from(products)
    .where(eq(products.id, productId)).limit(1)
  if (!product) return undefined

  const [{ maxOrder } = { maxOrder: 0 }] = await db
    .select({ maxOrder: sql<number>`coalesce(max(sort_order), 0)` })
    .from(productImages).where(eq(productImages.productId, productId))

  const row = {
    id: newId('pi'),
    productId,
    storageKey,
    sortOrder: (maxOrder ?? 0) + 1,
    createdAt: now(),
  }
  await db.insert(productImages).values(row)
  return row
}

export async function deleteProductImage(productId: string, imageId: string) {
  const result = await db.delete(productImages)
    .where(and(eq(productImages.id, imageId), eq(productImages.productId, productId)))
  return (result.rowsAffected ?? 0) > 0
}

export async function setProductStatus(id: string, status: 'published' | 'draft') {
  const result = await db.update(products)
    .set({ status, updatedAt: now() }).where(eq(products.id, id))
  return (result.rowsAffected ?? 0) > 0
}

/** Everything that would break if this product disappeared. */
export async function productReferences(id: string) {
  const [cat] = await db.select({ n: sql<number>`count(*)` })
    .from(catalogueProducts).where(eq(catalogueProducts.productId, id))
  const [vid] = await db.select({ n: sql<number>`count(*)` })
    .from(videoProducts).where(eq(videoProducts.productId, id))
  const [mock] = await db.select({ n: sql<number>`count(*)` })
    .from(roomProducts).where(eq(roomProducts.productId, id))
  return {
    catalogues: cat?.n ?? 0,
    videos: vid?.n ?? 0,
    mockups: mock?.n ?? 0,
    get total() { return this.catalogues + this.videos + this.mockups },
  }
}

/*
  Hard delete. Refuses while anything references the product unless forced,
  because the cascades are wide: catalogue and video membership, its own
  photographs, and its place in any mockup's "tiles used" all go with it.

  Designs and share bundles hold product ids in JSON with no foreign key, so a
  forced delete leaves those dangling. The renderers already skip products they
  cannot resolve, so an old PDF loses a tile rather than failing — but that is
  degradation, not correctness, which is why unpublishing is the recommended path.
*/
export async function deleteProduct(id: string, force: boolean) {
  const refs = await productReferences(id)
  if (refs.total > 0 && !force) return { deleted: false as const, refs }
  await db.delete(products).where(eq(products.id, id))
  return { deleted: true as const, refs }
}

/*
  Values already in use, so the New Tile form can offer them rather than invite
  typos. This is the other half of the normalisation rule: suggesting "Matt"
  stops anyone typing "matte" and quietly splitting the filter rail.
*/
export async function facetSuggestions() {
  const rows = await db.select({
    brand: products.brand,
    category: products.category,
    type: products.type,
    finish: products.finish,
    colour: products.colour,
    size: products.size,
    thickness: products.thickness,
  }).from(products)

  const collect = (key: keyof (typeof rows)[number]) =>
    [...new Set(rows.map((r) => r[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b))

  return {
    /* Offered to the admin as existing values, so a second "Varmora " with a
       trailing space never splits one brand into two. */
    brand: collect('brand'),
    category: collect('category'),
    type: collect('type'),
    finish: collect('finish'),
    colour: collect('colour'),
    size: collect('size'),
    thickness: collect('thickness'),
  }
}

/* ------------------------------------------------------------- collections */

export interface CollectionInput {
  name: string
  story?: string
  sizes?: string[]
}

export async function createCollection(input: CollectionInput) {
  const [{ maxOrder } = { maxOrder: 0 }] = await db
    .select({ maxOrder: sql<number>`coalesce(max(sort_order), 0)` }).from(collections)
  const row = {
    id: newId('c'),
    name: input.name.trim(),
    story: input.story?.trim() ?? '',
    sizes: (input.sizes ?? []).map(normaliseSize),
    sortOrder: maxOrder + 1,
    createdAt: now(),
    updatedAt: now(),
  }
  await db.insert(collections).values(row)
  return row
}

export async function updateCollection(id: string, input: Partial<CollectionInput>) {
  const [existing] = await db.select().from(collections).where(eq(collections.id, id)).limit(1)
  if (!existing) return undefined
  await db.update(collections).set({
    name: input.name?.trim() ?? existing.name,
    story: input.story?.trim() ?? existing.story,
    sizes: input.sizes ? input.sizes.map(normaliseSize) : existing.sizes,
    updatedAt: now(),
  }).where(eq(collections.id, id))
  const [updated] = await db.select().from(collections).where(eq(collections.id, id)).limit(1)
  return updated
}

/* A collection with products in it cannot be removed — the products would be
   orphaned, and the foreign key refuses anyway. Say so clearly. */
export async function deleteCollection(id: string) {
  const [count] = await db.select({ n: sql<number>`count(*)` })
    .from(products).where(eq(products.collectionId, id))
  const productCount = count?.n ?? 0
  if (productCount > 0) return { deleted: false as const, productCount }
  await db.delete(collections).where(eq(collections.id, id))
  return { deleted: true as const, productCount: 0 }
}

/* --------------------------------------------------------- membership sets */

/*
  Which products belong to a catalogue or a video. Replace-the-whole-set
  rather than add/remove one at a time: the admin screen edits a list, and a
  single write avoids a half-applied membership if something fails midway.
*/
async function replaceMembership(
  table: typeof catalogueProducts | typeof videoProducts,
  ownerColumn: 'catalogueId' | 'videoId',
  ownerId: string,
  productIds: string[],
) {
  const clear = db.delete(table).where(eq(table[ownerColumn as never] as never, ownerId as never))

  if (productIds.length === 0) {
    await clear
    return
  }

  const unique = [...new Set(productIds)]

  /*
    Name the bad ids before writing.

    The foreign key alone would reject the insert, which is enough for
    correctness — but it surfaces as an opaque 500, and the operator is left
    guessing which of two thousand rows was wrong. A bulk import with one typo
    is the ordinary case here, so the error has to say which id.
  */
  const found = await db.select({ id: products.id }).from(products)
    .where(inArray(products.id, unique))
  const known = new Set(found.map((r) => r.id))
  const missing = unique.filter((id) => !known.has(id))
  if (missing.length > 0) {
    const shown = missing.slice(0, 10).join(', ')
    throw new ConflictError(
      `Unknown product id${missing.length > 1 ? 's' : ''}: ${shown}` +
      `${missing.length > 10 ? ` (and ${missing.length - 10} more)` : ''}. ` +
      `Nothing was changed.`,
    )
  }

  const fill = db.insert(table).values(
    unique.map((productId, position) => ({ [ownerColumn]: ownerId, productId, position })) as never,
  )

  /*
    THE DELETE AND THE INSERT MUST COMMIT TOGETHER.

    Run as two awaits, a rejected insert leaves the delete already committed and
    the owner holding an EMPTY set — a catalogue of 21 products silently becomes
    a catalogue of none, and the admin sees only a 500. The insert rejects for
    an entirely ordinary reason: one unknown product id fails the foreign key,
    which is exactly what a bulk import with a typo produces.

    batch() wraps both in one transaction, so a bad id leaves the previous
    membership untouched. Verified against the real failure in
    tests/membership.test.ts.
  */
  await db.batch([clear, fill])
}

export const setCatalogueProducts = (id: string, ids: string[]) =>
  replaceMembership(catalogueProducts, 'catalogueId', id, ids)
export const setVideoProducts = (id: string, ids: string[]) =>
  replaceMembership(videoProducts, 'videoId', id, ids)

/* --------------------------------------------------- catalogues and videos */

export async function createCatalogue(input: {
  title: string; kind: 'collection' | 'full'; collectionId?: string | null; productIds?: string[]
}) {
  const [{ maxOrder } = { maxOrder: 0 }] = await db
    .select({ maxOrder: sql<number>`coalesce(max(sort_order), 0)` }).from(catalogues)
  const row = {
    id: newId('cat'),
    title: input.title.trim(),
    kind: input.kind,
    collectionId: input.collectionId ?? null,
    fileKey: null,
    sortOrder: maxOrder + 1,
    createdAt: now(),
    updatedAt: now(),
  }
  await db.insert(catalogues).values(row)
  if (input.productIds) await setCatalogueProducts(row.id, input.productIds)
  return row
}

export async function updateCatalogue(id: string, input: {
  title?: string; collectionId?: string | null; productIds?: string[]
}) {
  const [existing] = await db.select().from(catalogues).where(eq(catalogues.id, id)).limit(1)
  if (!existing) return undefined
  await db.update(catalogues).set({
    title: input.title?.trim() ?? existing.title,
    collectionId: input.collectionId === undefined ? existing.collectionId : input.collectionId,
    updatedAt: now(),
  }).where(eq(catalogues.id, id))
  if (input.productIds) await setCatalogueProducts(id, input.productIds)
  const [updated] = await db.select().from(catalogues).where(eq(catalogues.id, id)).limit(1)
  return updated
}

export async function deleteCatalogue(id: string) {
  const result = await db.delete(catalogues).where(eq(catalogues.id, id))
  return (result.rowsAffected ?? 0) > 0
}

export async function createVideo(input: {
  title: string; fileKey?: string; durationLabel?: string
  collectionId?: string | null; productIds?: string[]
}) {
  const [{ maxOrder } = { maxOrder: 0 }] = await db
    .select({ maxOrder: sql<number>`coalesce(max(sort_order), 0)` }).from(videos)
  const row = {
    id: newId('v'),
    title: input.title.trim(),
    durationLabel: input.durationLabel?.trim() ?? '',
    /* Empty until a file is uploaded — the player already reads that as
       'asset pending' and shows the panel naming what to supply. */
    fileKey: input.fileKey?.trim() ?? '',
    collectionId: input.collectionId ?? null,
    sortOrder: maxOrder + 1,
    createdAt: now(),
    updatedAt: now(),
  }
  await db.insert(videos).values(row)
  if (input.productIds) await setVideoProducts(row.id, input.productIds)
  return row
}

export async function updateVideo(id: string, input: {
  title?: string; fileKey?: string; durationLabel?: string
  collectionId?: string | null; productIds?: string[]
}) {
  const [existing] = await db.select().from(videos).where(eq(videos.id, id)).limit(1)
  if (!existing) return undefined
  await db.update(videos).set({
    title: input.title?.trim() ?? existing.title,
    fileKey: input.fileKey?.trim() ?? existing.fileKey,
    durationLabel: input.durationLabel?.trim() ?? existing.durationLabel,
    collectionId: input.collectionId === undefined ? existing.collectionId : input.collectionId,
    updatedAt: now(),
  }).where(eq(videos.id, id))
  if (input.productIds) await setVideoProducts(id, input.productIds)
  const [updated] = await db.select().from(videos).where(eq(videos.id, id)).limit(1)
  return updated
}

export async function deleteVideo(id: string) {
  const result = await db.delete(videos).where(eq(videos.id, id))
  return (result.rowsAffected ?? 0) > 0
}

/* --------------------------------------------------------- TTMockup mockups */

/*
  A mockup is a picture, a name, a category and a description. The picture is
  attached through the asset routes like every other upload; these handle the
  words, and the row the picture hangs on.
*/
export interface MockupInput {
  name: string
  category: string
  description?: string
  /** The tiles used in the mockup, in order. Omitted on an edit = unchanged. */
  productIds?: string[]
}

export class UnknownTilesError extends Error {
  constructor(readonly ids: string[]) { super('unknown tiles') }
}

/*
  Replaces a mockup's tile list. Every id has to be a tile that exists — a
  typo or a tile deleted since the admin opened the page is refused by name
  rather than silently dropped, so the list saved is the list they saw.
*/
async function setRoomProducts(roomId: string, productIds: string[]) {
  const ids = [...new Set(productIds)]
  if (ids.length > 0) {
    const found = await db.select({ id: products.id }).from(products).where(inArray(products.id, ids))
    const known = new Set(found.map((f) => f.id))
    const missing = ids.filter((id) => !known.has(id))
    if (missing.length > 0) throw new UnknownTilesError(missing)
  }
  await db.delete(roomProducts).where(eq(roomProducts.roomId, roomId))
  if (ids.length > 0) {
    await db.insert(roomProducts).values(ids.map((productId, position) => ({ roomId, productId, position })))
  }
}

async function productIdsOf(roomId: string) {
  const rows = await db.select({ productId: roomProducts.productId }).from(roomProducts)
    .where(eq(roomProducts.roomId, roomId)).orderBy(asc(roomProducts.position))
  return rows.map((r) => r.productId)
}

/*
  "Living room", "living room" and "Living Room " are one category to a
  person and three filter chips to a computer. A value that matches an
  existing category apart from case and spacing takes that category's
  spelling, so TTMockup's filter never splits one kind of room in two.
*/
async function settleCategory(value: string): Promise<string> {
  const tidy = value.trim().replace(/\s+/g, ' ')
  const existing = await db.selectDistinct({ category: rooms.category }).from(rooms)
  const same = existing.find((r) => r.category.toLowerCase() === tidy.toLowerCase())
  return same ? same.category : tidy
}

export async function createRoom(input: MockupInput) {
  /* New mockups go to the end of the deck, where the admin will look for them. */
  const [{ maxOrder } = { maxOrder: -1 }] = await db
    .select({ maxOrder: sql<number>`coalesce(max(sort_order), -1)` }).from(rooms)
  const row = {
    id: newId('r'),
    name: input.name.trim(),
    category: await settleCategory(input.category),
    description: input.description?.trim() ?? '',
    renderKey: null,
    panoKey: null,
    sortOrder: maxOrder + 1,
    createdAt: now(),
    updatedAt: now(),
  }
  /* The tiles are checked before the mockup exists, so a bad id never leaves
     a half-made mockup behind. */
  if (input.productIds?.length) {
    const ids = [...new Set(input.productIds)]
    const found = await db.select({ id: products.id }).from(products).where(inArray(products.id, ids))
    const known = new Set(found.map((f) => f.id))
    const missing = ids.filter((id) => !known.has(id))
    if (missing.length > 0) throw new UnknownTilesError(missing)
  }
  await db.insert(rooms).values(row)
  if (input.productIds) await setRoomProducts(row.id, input.productIds)
  return { ...row, productIds: await productIdsOf(row.id) }
}

export async function updateRoom(id: string, input: Partial<MockupInput>) {
  const [existing] = await db.select().from(rooms).where(eq(rooms.id, id)).limit(1)
  if (!existing) return undefined
  if (input.productIds) await setRoomProducts(id, input.productIds)
  await db.update(rooms).set({
    name: input.name?.trim() ?? existing.name,
    category: input.category !== undefined ? await settleCategory(input.category) : existing.category,
    description: input.description?.trim() ?? existing.description,
    updatedAt: now(),
  }).where(eq(rooms.id, id))
  const [updated] = await db.select().from(rooms).where(eq(rooms.id, id)).limit(1)
  return updated ? { ...updated, productIds: await productIdsOf(id) } : undefined
}

/*
  Removes the mockup and says which pictures it was holding, so the caller can
  delete those too. The picture IS the mockup: keeping its files after the
  mockup is gone would leave bytes in the bucket that nothing lists.
*/
export async function deleteRoom(id: string): Promise<{ deleted: boolean; keys: string[] }> {
  const [existing] = await db.select().from(rooms).where(eq(rooms.id, id)).limit(1)
  if (!existing) return { deleted: false, keys: [] }
  await db.delete(rooms).where(eq(rooms.id, id))
  return {
    deleted: true,
    keys: [existing.renderKey, existing.panoKey].filter((k): k is string => Boolean(k)),
  }
}


/* ------------------------------------------------------------------ admin views */

/** Every product including drafts — the client-facing API never shows these. */
export async function listAllProducts() {
  return db.select().from(products).orderBy(asc(products.sortOrder))
}

/* ------------------------------------------------------------------ history */

/*
  A record as it is BEFORE a change, for the activity history: its name for
  the line, and its fields for the before/after list. Read before the write,
  because afterwards the "before" is gone.
*/
export async function rowById(kind: 'product' | 'collection' | 'catalogue' | 'video' | 'room', id: string) {
  const table = { product: products, collection: collections, catalogue: catalogues, video: videos, room: rooms }[kind]
  const [row] = await db.select().from(table).where(eq(table.id, id)).limit(1)
  return row as Record<string, unknown> | undefined
}
