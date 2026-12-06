import { Router } from 'express'
import { z } from 'zod'
import { route, param, parseBody, notFound, ApiError } from '../http.js'
import { requireAdmin } from '../auth/middleware.js'
import { generationCounts } from '../repo/generations.js'
import * as admin from '../repo/admin.js'
import * as cascade from '../repo/productCascade.js'
import * as assetsRepo from '../repo/assets.js'
import { catalogueStats } from '../repo/catalogue.js'
import * as cache from '../repo/cache.js'
import { record, requireReason, diff, listActivity } from '../activity.js'
import { db } from '../db/client.js'
import { activity } from '../db/schema.js'

/*
  The admin area: creating and maintaining the catalogue (spec §4).

  Every route is admin-only, and requireAdmin is attached per route rather than
  at the mount point — see the note in routes/studio.ts for why the shorter
  spellings silently over-reach.

  Every write ends with cache.refresh(). That is the single rule the catalogue
  cache asks of its callers; skip it and the showroom keeps serving yesterday's
  catalogue until the process restarts.
*/

export const adminRouter = Router()

/*
  Wraps a write so the read cache is always rebuilt afterwards.

  Nothing needs doing for the PDF cache: its keys are derived from a catalogue
  fingerprint that is read fresh per request, so an edit invalidates every
  affected document by construction. This deliberately does NOT depend on the
  write arriving through this router — the bulk importer and any maintenance
  script get the same guarantee. See src/pdf/cache.ts.
*/
const afterWrite = async <T>(work: Promise<T>): Promise<T> => {
  const result = await work
  await cache.refresh()
  return result
}

/*
  HISTORY. Every write below records a line in Activity: who, what, and — for
  anything that changes or removes existing data — the reason, which
  requireReason() insists on before the write happens.
*/
const tileName = (r: Record<string, unknown> | undefined) => (r ? `${r.name} (${r.code})` : '')
const TILE_FIELDS = [
  'name', 'code', 'collection', 'brand', 'category', 'pattern', 'type', 'finish', 'colour', 'size',
  'sizes', 'finishes', 'thickness', 'description', 'price', 'priceUnit', 'status', 'availability', 'availabilityNote',
] as const
/* The collection by name, not by id — an admin reads "Terra → Lumen". */
const readable = (r: Record<string, unknown> | undefined): Record<string, unknown> | undefined =>
  r ? { ...r, collection: cache.getCollection(String(r.collectionId))?.name ?? r.collectionId } : undefined

const conflict = (err: unknown): never => {
  if (err instanceof admin.ConflictError) throw new ApiError(409, err.message)
  throw err
}

/* ------------------------------------------------------------------ overview */

/*
  Counts read differently here on purpose (spec §13a rule 4): in the client-facing
  app the number is a range, in the admin area it is a to-do list.
*/
/*
  HOW MANY IMAGES THE AI MODEL HAS GENERATED — the Dashboard in the account menu.
  Counts only (total, today, week, month, year, last 30 days, last 12 months).
  Admin only, unlike the public endpoint the separate usage dashboard reads.
*/
adminRouter.get('/generations', requireAdmin, route(async (_req, res) => {
  res.set('Cache-Control', 'no-store')
  res.json(await generationCounts())
}))

adminRouter.get('/stats', requireAdmin, route(async (_req, res) => {
  res.json(await catalogueStats())
}))

/** Existing facet values, so the New Tile form suggests rather than invites typos. */
adminRouter.get('/facets', requireAdmin, route(async (_req, res) => {
  res.json(await admin.facetSuggestions())
}))

/* ------------------------------------------------------------------ products */

const productSchema = z.object({
  name: z.string().min(1, 'A name is required.').max(160),
  code: z.string().min(1, 'A product code is required.').max(40),
  collectionId: z.string().min(1, 'Choose a collection.').max(64),
  /* Who makes it, where it may be laid, and how the face repeats. Optional on
     a PATCH: an edit that does not mention them leaves them alone. */
  brand: z.string().max(80).optional(),
  category: z.string().max(60).optional(),
  pattern: z.enum(['endless', 'random', ''], {
    message: 'A pattern tag is either "endless" or "random".',
  }).optional(),
  type: z.string().min(1).max(60),
  finish: z.string().min(1).max(60),
  colour: z.string().min(1).max(60),
  size: z.string().min(1).max(40),
  /* Every format it is made in. The row's own size is added by the repo, so a
     caller that sends none still gets a truthful list of one. */
  sizes: z.array(z.string().max(40)).max(24).optional(),
  finishes: z.array(z.string().max(60)).max(24).optional(),
  thickness: z.string().min(1).max(30),
  description: z.string().max(2000).optional(),
  variantGroup: z.string().max(120).nullish(),
  status: z.enum(['published', 'draft']).optional(),
  /* Whole rupees. null = price on request, which every screen says out loud
     rather than printing a zero. */
  price: z.number().int('Price must be a whole number of rupees.').min(0).max(100_000_000).nullish(),
  priceUnit: z.enum(['panel', 'sqft', 'sqm']).optional(),
  /* Whether the showroom can supply it — shown in the Product Portfolio. */
  availability: z.enum(['', 'in-stock', 'low-stock', 'out-of-stock', 'made-to-order']).optional(),
  availabilityNote: z.string().max(120).optional(),
  /* What the photograph shows: one tile, or several tiles already laid. */
  faceShows: z.enum(['single', 'laid']).optional(),
})

/** Includes drafts — this is the only place they are visible. */
adminRouter.get('/products', requireAdmin, route(async (_req, res) => {
  res.json(await admin.listAllProducts())
}))

adminRouter.post('/products', requireAdmin, route(async (req, res) => {
  const input = parseBody(productSchema, req.body)
  const created = await afterWrite(admin.createProduct(input)).catch(conflict)
  await record(req, { action: 'created', entityType: 'tile', entityId: created.id, entityName: tileName(created) })
  res.status(201).json(created)
}))

adminRouter.patch('/products/:id', requireAdmin, route(async (req, res) => {
  const input = parseBody(productSchema.partial(), req.body)
  const reason = requireReason(req, 'editing this tile')
  const before = readable(await admin.rowById('product', param(req, 'id')))
  const updated = await afterWrite(admin.updateProduct(param(req, 'id'), input)).catch(conflict)
  if (!updated) throw notFound('Product not found')
  const changes = diff(before, readable(updated as Record<string, unknown>), [...TILE_FIELDS])
  if (Object.keys(changes).length > 0) {
    await record(req, { action: 'edited', entityType: 'tile', entityId: updated.id, entityName: tileName(updated), reason, changes })
  }
  res.json(updated)
}))

/*
  Publish / unpublish. Unpublishing is the normal way to retire a tile: it
  vanishes from every client-facing view while every PDF already handed to a
  client still resolves its specifications.
*/
adminRouter.post('/products/:id/publish', requireAdmin, route(async (req, res) => {
  const reason = requireReason(req, 'showing this tile again')
  const before = await admin.rowById('product', param(req, 'id'))
  const ok = await afterWrite(admin.setProductStatus(param(req, 'id'), 'published'))
  if (!ok) throw notFound('Product not found')
  await record(req, { action: 'shown', entityType: 'tile', entityId: param(req, 'id'), entityName: tileName(before), reason })
  res.json({ status: 'published' })
}))

adminRouter.post('/products/:id/unpublish', requireAdmin, route(async (req, res) => {
  const reason = requireReason(req, 'hiding this tile')
  const before = await admin.rowById('product', param(req, 'id'))
  const ok = await afterWrite(admin.setProductStatus(param(req, 'id'), 'draft'))
  if (!ok) throw notFound('Product not found')
  await record(req, { action: 'hidden', entityType: 'tile', entityId: param(req, 'id'), entityName: tileName(before), reason })
  res.json({ status: 'draft' })
}))

/*
  A tile's other photographs. The bytes are uploaded through /api/assets/product
  exactly as the main photo is; this only records which tile they belong to and
  in what order, so the portfolio can stack them.
*/
const productImageSchema = z.object({ storageKey: z.string().min(1).max(200) })

/* The admin needs the row ids to remove one; the showroom only ever needs the
   keys, which is why the catalogue payload carries those alone. */
adminRouter.get('/products/:id/images', requireAdmin, route(async (req, res) => {
  res.json(await admin.listProductImages(param(req, 'id')))
}))

adminRouter.post('/products/:id/images', requireAdmin, route(async (req, res) => {
  const { storageKey } = parseBody(productImageSchema, req.body)
  const row = await afterWrite(admin.addProductImage(param(req, 'id'), storageKey))
  if (!row) throw notFound('Product not found')
  await record(req, {
    action: 'photo-added', entityType: 'tile', entityId: param(req, 'id'),
    entityName: tileName(await admin.rowById('product', param(req, 'id'))),
  })
  res.status(201).json(row)
}))

adminRouter.delete('/products/:id/images/:imageId', requireAdmin, route(async (req, res) => {
  const reason = requireReason(req, "removing this tile's photograph")
  const ok = await afterWrite(admin.deleteProductImage(param(req, 'id'), param(req, 'imageId')))
  if (!ok) throw notFound('Image not found')
  await record(req, {
    action: 'photo-removed', entityType: 'tile', entityId: param(req, 'id'),
    entityName: tileName(await admin.rowById('product', param(req, 'id'))), reason,
  })
  res.json({ deleted: true })
}))

/*
  What goes with a tile when it is deleted — every mockup, showroom room,
  rendered mockup and board built on it (repo/productCascade.ts). The admin is
  shown this list before confirming.
*/
adminRouter.get('/products/:id/references', requireAdmin, route(async (req, res) => {
  const usage = await cascade.productUsage(param(req, 'id'))
  const total = usage.catalogues + usage.videos + usage.mockups.length + usage.showroomRooms.length
    + usage.renders.length + usage.moodboards.length + usage.freestyle.length
  res.json({ ...usage, total })
}))

adminRouter.delete('/products/:id', requireAdmin, route(async (req, res) => {
  const reason = requireReason(req, 'deleting this tile')
  const before = await admin.rowById('product', param(req, 'id'))
  const outcome = await afterWrite(cascade.deleteProductEverywhere(param(req, 'id')))
  if (!outcome.deleted) throw notFound('Product not found')

  const { usage } = outcome
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  const alsoGone = [
    usage.mockups.length && plural(usage.mockups.length, 'TTMockup mockup'),
    usage.showroomRooms.length && plural(usage.showroomRooms.length, 'showroom room'),
    usage.renders.length && plural(usage.renders.length, 'rendered mockup'),
    usage.moodboards.length && plural(usage.moodboards.length, 'moodboard'),
    usage.freestyle.length && plural(usage.freestyle.length, 'Free Style board'),
  ].filter(Boolean).join(', ')
  await record(req, {
    action: 'deleted', entityType: 'tile', entityId: param(req, 'id'),
    entityName: tileName(before) + (alsoGone ? ` — with ${alsoGone}` : ''), reason,
  })
  res.json({ deleted: true, removed: usage, filesRemoved: outcome.filesRemoved })
}))

/* --------------------------------------------------------------- collections */

const collectionSchema = z.object({
  name: z.string().min(1, 'A name is required.').max(120),
  story: z.string().max(4000).optional(),
  sizes: z.array(z.string().max(40)).max(30).optional(),
})

adminRouter.post('/collections', requireAdmin, route(async (req, res) => {
  const input = parseBody(collectionSchema, req.body)
  const created = await afterWrite(admin.createCollection(input))
  await record(req, { action: 'created', entityType: 'collection', entityId: created.id, entityName: created.name })
  res.status(201).json(created)
}))

adminRouter.patch('/collections/:id', requireAdmin, route(async (req, res) => {
  const input = parseBody(collectionSchema.partial(), req.body)
  const reason = requireReason(req, 'editing this collection')
  const before = await admin.rowById('collection', param(req, 'id'))
  const updated = await afterWrite(admin.updateCollection(param(req, 'id'), input))
  if (!updated) throw notFound('Collection not found')
  const changes = diff(before, updated as Record<string, unknown>, ['name', 'story', 'sizes'])
  if (Object.keys(changes).length > 0) {
    await record(req, { action: 'edited', entityType: 'collection', entityId: updated.id, entityName: updated.name, reason, changes })
  }
  res.json(updated)
}))

adminRouter.delete('/collections/:id', requireAdmin, route(async (req, res) => {
  const reason = requireReason(req, 'deleting this collection')
  const before = await admin.rowById('collection', param(req, 'id'))
  const outcome = await afterWrite(admin.deleteCollection(param(req, 'id')))
  if (!outcome.deleted) {
    throw new ApiError(409,
      `This collection still holds ${outcome.productCount} product(s). ` +
      `Move or delete them first.`)
  }
  await record(req, { action: 'deleted', entityType: 'collection', entityId: param(req, 'id'), entityName: String(before?.name ?? ''), reason })
  res.json({ deleted: true })
}))

/* --------------------------------------------------------------- catalogues */

const catalogueSchema = z.object({
  title: z.string().min(1).max(200),
  kind: z.enum(['collection', 'full']),
  collectionId: z.string().max(64).nullish(),
  productIds: z.array(z.string().max(64)).max(2000).optional(),
})

adminRouter.post('/catalogues', requireAdmin, route(async (req, res) => {
  const input = parseBody(catalogueSchema, req.body)
  const created = await afterWrite(admin.createCatalogue(input)).catch(conflict)
  await record(req, { action: 'created', entityType: 'brochure', entityId: created.id, entityName: created.title })
  res.status(201).json(created)
}))

adminRouter.patch('/catalogues/:id', requireAdmin, route(async (req, res) => {
  const input = parseBody(catalogueSchema.partial().omit({ kind: true }), req.body)
  const reason = requireReason(req, 'editing this brochure')
  const before = await admin.rowById('catalogue', param(req, 'id'))
  const beforeTiles = cache.getCatalogue(param(req, 'id'))?.productIds.length
  const updated = await afterWrite(admin.updateCatalogue(param(req, 'id'), input)).catch(conflict)
  if (!updated) throw notFound('Catalogue not found')
  const changes = diff(before, updated as Record<string, unknown>, ['title', 'collectionId'])
  if (input.productIds && input.productIds.length !== beforeTiles) changes.tiles = [beforeTiles ?? 0, input.productIds.length]
  await record(req, { action: 'edited', entityType: 'brochure', entityId: param(req, 'id'), entityName: String(updated.title), reason, changes })
  res.json(updated)
}))

adminRouter.delete('/catalogues/:id', requireAdmin, route(async (req, res) => {
  const reason = requireReason(req, 'deleting this brochure')
  const before = await admin.rowById('catalogue', param(req, 'id'))
  const ok = await afterWrite(admin.deleteCatalogue(param(req, 'id')))
  if (!ok) throw notFound('Catalogue not found')
  await record(req, { action: 'deleted', entityType: 'brochure', entityId: param(req, 'id'), entityName: String(before?.title ?? ''), reason })
  res.json({ deleted: true })
}))

/* ------------------------------------------------------------------- videos */

const videoSchema = z.object({
  title: z.string().min(1).max(200),
  /* Optional on create: the ordinary flow is to make the entry, then upload
     the file to it. Requiring a filename up front forced an admin to invent one
     before they had anything to name. */
  fileKey: z.string().max(200).optional(),
  durationLabel: z.string().max(20).optional(),
  collectionId: z.string().max(64).nullish(),
  productIds: z.array(z.string().max(64)).max(500).optional(),
})

adminRouter.post('/videos', requireAdmin, route(async (req, res) => {
  const input = parseBody(videoSchema, req.body)
  const created = await afterWrite(admin.createVideo(input)).catch(conflict)
  await record(req, { action: 'created', entityType: 'video', entityId: created.id, entityName: created.title })
  res.status(201).json(created)
}))

adminRouter.patch('/videos/:id', requireAdmin, route(async (req, res) => {
  const input = parseBody(videoSchema.partial(), req.body)
  const reason = requireReason(req, 'editing this video')
  const before = await admin.rowById('video', param(req, 'id'))
  const updated = await afterWrite(admin.updateVideo(param(req, 'id'), input)).catch(conflict)
  if (!updated) throw notFound('Video not found')
  const changes = diff(before, updated as Record<string, unknown>, ['title', 'durationLabel', 'collectionId'])
  await record(req, { action: 'edited', entityType: 'video', entityId: param(req, 'id'), entityName: String(updated.title), reason, changes })
  res.json(updated)
}))

adminRouter.delete('/videos/:id', requireAdmin, route(async (req, res) => {
  const reason = requireReason(req, 'deleting this video')
  const before = await admin.rowById('video', param(req, 'id'))
  const ok = await afterWrite(admin.deleteVideo(param(req, 'id')))
  if (!ok) throw notFound('Video not found')
  await record(req, { action: 'deleted', entityType: 'video', entityId: param(req, 'id'), entityName: String(before?.title ?? ''), reason })
  res.json({ deleted: true })
}))

/* -------------------------------------------------------- TTMockup mockups */

/*
  A mockup is created from its words; the picture is uploaded and attached
  through /api/assets like every other image. The admin's "+" does both in one
  go, so a mockup without a picture only exists if that upload failed — and
  TTMockup does not show it until the picture is there.
*/

const mockupSchema = z.object({
  name: z.string().trim().min(1, 'Give the mockup a name.').max(160),
  category: z.string().trim().min(1, 'Choose a category — Living room, Bathroom, Kitchen…').max(80),
  description: z.string().max(4000).optional(),
  /* The tiles used in it, picked from the Product Portfolio. */
  productIds: z.array(z.string().min(1).max(64)).max(60, 'A mockup can list up to 60 tiles.').optional(),
})

/* A tile that no longer exists is named, not dropped without a word. */
const withTiles = async <T>(work: Promise<T>): Promise<T> => {
  try {
    return await work
  } catch (err) {
    if (err instanceof admin.UnknownTilesError) {
      throw new ApiError(400, `${err.ids.length === 1 ? 'A tile' : `${err.ids.length} tiles`} in the list no longer exist${err.ids.length === 1 ? 's' : ''} (${err.ids.join(', ')}). Remove ${err.ids.length === 1 ? 'it' : 'them'} and save again.`)
    }
    throw err
  }
}

adminRouter.post('/rooms', requireAdmin, route(async (req, res) => {
  const input = parseBody(mockupSchema, req.body)
  const created = await afterWrite(withTiles(admin.createRoom(input)))
  await record(req, { action: 'created', entityType: 'mockup', entityId: created.id, entityName: `${created.name} · ${created.category}` })
  res.status(201).json(created)
}))

adminRouter.patch('/rooms/:id', requireAdmin, route(async (req, res) => {
  const input = parseBody(mockupSchema.partial(), req.body)
  const reason = requireReason(req, 'editing this mockup')
  const before = await admin.rowById('room', param(req, 'id'))
  const beforeTiles = cache.getRoom(param(req, 'id'))?.productIds ?? []
  const updated = await afterWrite(withTiles(admin.updateRoom(param(req, 'id'), input)))
  if (!updated) throw notFound('Mockup not found')
  const changes = diff(before, updated as Record<string, unknown>, ['name', 'category', 'description'])
  if (input.productIds && JSON.stringify(input.productIds) !== JSON.stringify(beforeTiles)) {
    const names = (ids: string[]) => ids.map((id) => cache.getProduct(id)?.name ?? id).join(', ') || 'none'
    changes.tiles = [names(beforeTiles), names(updated.productIds)]
  }
  if (Object.keys(changes).length > 0) {
    await record(req, { action: 'edited', entityType: 'mockup', entityId: updated.id, entityName: updated.name, reason, changes })
  }
  res.json(updated)
}))

/*
  Deleting a mockup deletes its pictures with it. They belonged to nothing
  else, and leaving them would put files in the bucket that no screen lists.
  deleteAsset still refuses anything another record points at, so a picture
  somehow shared with something else survives.
*/
adminRouter.delete('/rooms/:id', requireAdmin, route(async (req, res) => {
  const reason = requireReason(req, 'deleting this mockup')
  const before = await admin.rowById('room', param(req, 'id'))
  const outcome = await afterWrite(admin.deleteRoom(param(req, 'id')))
  if (!outcome.deleted) throw notFound('Mockup not found')
  await record(req, {
    action: 'deleted', entityType: 'mockup', entityId: param(req, 'id'),
    entityName: before ? `${before.name} · ${before.category}` : '', reason,
  })

  let filesRemoved = 0
  for (const key of outcome.keys) {
    if (await assetsRepo.deleteAssetByKey(key)) filesRemoved++
  }
  res.json({ deleted: true, filesRemoved })
}))

/* ------------------------------------------------------------------ activity */

/*
  The history, newest first, for Admin → Activity. Filters by who, by what
  kind of thing, by action, and by words in the name or the reason; `before`
  pages further back. The list of people comes with it, for the filter.
*/
adminRouter.get('/activity', requireAdmin, route(async (req, res) => {
  const str = (k: string) => (typeof req.query[k] === 'string' && req.query[k] ? String(req.query[k]) : undefined)
  const entries = await listActivity({
    limit: Number(req.query.limit) || 60,
    before: str('before'),
    actorId: str('actor'),
    entityType: str('type'),
    action: str('action'),
    group: str('group'),
    q: str('q'),
  })
  const actors = await db.selectDistinct({ id: activity.actorId, name: activity.actorName }).from(activity)
  res.json({ entries, actors: actors.filter((a) => a.id) })
}))
