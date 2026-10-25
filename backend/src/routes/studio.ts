import { Router } from 'express'
import { z } from 'zod'
import { route, param, parseBody, notFound, ApiError } from '../http.js'
import { requireAuth } from '../auth/middleware.js'
import * as studio from '../repo/designs.js'
import * as cache from '../repo/cache.js'
import { record, requireReason } from '../activity.js'
import { db } from '../db/client.js'
import { products } from '../db/schema.js'
import { inArray } from 'drizzle-orm'

/*
  The owner's work: designs and favourites.

  These are the app's only real write endpoints besides share, and they exist to
  stop DECO COVER work living solely in one iPad's browser storage.

  Every write is an upsert keyed on an id the client may generate itself. That is
  what makes offline work safe: the iPad saves locally, keeps going, and pushes
  the same design later without creating duplicates.
*/

export const studioRouter = Router()

/*
  Everything here is the showroom's own work, so every route needs an account.

  requireAuth is attached to each route individually, and that verbosity is
  deliberate. Both shorter spellings are wrong when this router is mounted on a
  shared '/api' prefix:

    app.use('/api', requireAuth, studioRouter)  — gates every OTHER /api route
                                                  registered after this line
    studioRouter.use(requireAuth)               — runs for every request the
                                                  router receives, matched or not

  Both quietly put the public health check and the catalogue PDFs behind a
  login. Per-route is unambiguous and has no ordering dependency.
*/

/* ---------------------------------------------------------------- designs */

const itemsSchema = z.array(z.record(z.string(), z.unknown())).max(200)

const designSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  kind: z.enum(['moodboard', 'freestyle']),
  name: z.string().max(120).optional(),
  items: itemsSchema,
  clientName: z.string().max(120).nullish(),
  projectName: z.string().max(120).nullish(),
})

studioRouter.get('/designs', requireAuth, route(async (req, res) => {
  const kind = req.query.kind
  const filter = kind === 'moodboard' || kind === 'freestyle' ? kind : undefined
  res.json(await studio.listDesigns(filter))
}))

studioRouter.get('/designs/:id', requireAuth, route(async (req, res) => {
  const design = await studio.getDesign(param(req, 'id'))
  if (!design) throw notFound('Design not found')
  res.json(design)
}))

/*
  Only moodboards appear in the catalogue payload, so only they need the cache
  rebuilt. Free Style designs are fetched directly and would otherwise trigger a
  full eleven-table reload on every autosave.
*/
const refreshIfPublished = async (kind: 'moodboard' | 'freestyle') => {
  if (kind === 'moodboard') await cache.refresh()
}

/*
  A MOODBOARD is showroom content — TT Moodboards lists it for every visitor,
  and its mockups go into TTMockup — so only an admin may make, change or
  delete one. Free Style designs stay anyone's.
*/
function adminForMoodboards(kind: string | undefined, role: string | undefined) {
  if (kind === 'moodboard' && role !== 'admin') {
    throw new ApiError(403, 'Only an admin can create or change a Moodboard.')
  }
}

/* A board's tiles by name, for the history's before/after. */
const tileNames = (items: unknown[] | undefined) =>
  (items ?? [])
    .map((i) => (i as { kind?: string; productId?: string }))
    .filter((i) => i.kind === 'material' && i.productId)
    .map((i) => cache.getProduct(i.productId!)?.name ?? i.productId)
    .join(', ') || 'none'

/*
  Saving a Moodboard: a new one is recorded as created; changing an existing
  one needs a reason and records what changed. Free Style designs are a
  person's own sketchpad and are not recorded.
*/
async function saveAndRecord(req: Parameters<Parameters<typeof route>[0]>[0], input: Parameters<typeof studio.saveDesign>[0]) {
  const existing = input.id ? await studio.getDesign(input.id) : undefined

  /* What would change, worked out BEFORE the write: saving a moodboard exactly
     as it is changes nothing, so it needs no reason and leaves no line. */
  const changes: Record<string, [unknown, unknown]> = {}
  if (input.kind === 'moodboard' && existing) {
    const name = input.name ?? existing.name
    if (existing.name !== name) changes.name = [existing.name, name]
    const before = tileNames(existing.items as unknown[])
    const after = tileNames(input.items as unknown[])
    if (before !== after) changes.tiles = [before, after]
  }
  const changed = Object.keys(changes).length > 0
  const reason = changed ? requireReason(req, 'changing this moodboard') : null

  const saved = await studio.saveDesign(input)
  if (saved.kind === 'moodboard') {
    if (!existing) {
      await record(req, { action: 'created', entityType: 'moodboard', entityId: saved.id, entityName: saved.name })
    } else if (changed) {
      await record(req, { action: 'edited', entityType: 'moodboard', entityId: saved.id, entityName: saved.name, reason, changes })
    }
  }
  return saved
}

/*
  A BOARD WITH A DELETED TILE IS GONE. Deleting a tile deletes every board it
  stood on (repo/productCascade.ts) — but an iPad that was offline still holds
  its own copy and would push it straight back. So a board naming a tile that
  no longer exists is refused with 410, and the app drops its copy.
*/
async function refuseDeletedTiles(items: unknown[]) {
  const ids = [...new Set(items
    .map((i) => i as { kind?: string; productId?: string })
    .filter((i) => i.kind === 'material' && i.productId)
    .map((i) => i.productId!))]
  if (ids.length === 0) return
  /* The products TABLE, not the showroom cache: a hidden tile is not deleted. */
  const found = await db.select({ id: products.id }).from(products).where(inArray(products.id, ids))
  if (found.length < ids.length) {
    throw new ApiError(410, 'A tile on this board has been deleted, so the board was deleted with it.')
  }
}

studioRouter.put('/designs/:id', requireAuth, route(async (req, res) => {
  const input = parseBody(designSchema, { ...req.body, id: param(req, 'id') })
  adminForMoodboards(input.kind, req.user?.role)
  await refuseDeletedTiles(input.items)
  const saved = await saveAndRecord(req, input)
  await refreshIfPublished(saved.kind)
  res.json(saved)
}))

studioRouter.post('/designs', requireAuth, route(async (req, res) => {
  const input = parseBody(designSchema, req.body)
  adminForMoodboards(input.kind, req.user?.role)
  await refuseDeletedTiles(input.items)
  const saved = await saveAndRecord(req, input)
  await refreshIfPublished(saved.kind)
  res.status(201).json(saved)
}))

studioRouter.delete('/designs/:id', requireAuth, route(async (req, res) => {
  const existing = await studio.getDesign(param(req, 'id'))
  adminForMoodboards(existing?.kind, req.user?.role)
  const reason = existing?.kind === 'moodboard' ? requireReason(req, 'deleting this moodboard') : null
  const outcome = await studio.deleteDesign(param(req, 'id'))
  if (outcome === 'missing') throw notFound('Design not found')
  if (outcome === 'protected') {
    throw new ApiError(409, 'This board ships with Tile Theory and cannot be deleted. Duplicate it instead.')
  }
  if (existing) await refreshIfPublished(existing.kind)
  if (existing?.kind === 'moodboard') {
    await record(req, { action: 'deleted', entityType: 'moodboard', entityId: existing.id, entityName: existing.name, reason })
  }
  res.json({ deleted: true })
}))

/* ------------------------------------------------------------- favourites */

const favouritesSchema = z.object({
  productIds: z.array(z.string().min(1).max(64)).max(500),
})

studioRouter.get('/favourites/:deviceId', requireAuth, route(async (req, res) => {
  res.json({ productIds: await studio.listFavourites(param(req, 'deviceId')) })
}))

/* Replace-the-whole-list, which is how the iPad reconciles after being offline. */
studioRouter.put('/favourites/:deviceId', requireAuth, route(async (req, res) => {
  const { productIds } = parseBody(favouritesSchema, req.body)
  /* Silently drop ids that no longer exist rather than failing the whole sync —
     a deleted product must not block the owner's shortlist from saving. */
  const known = productIds.filter((id) => cache.getProduct(id))
  await studio.setFavourites(param(req, 'deviceId'), known)
  res.json({ productIds: known, dropped: productIds.length - known.length })
}))

studioRouter.post('/favourites/:deviceId/:productId', requireAuth, route(async (req, res) => {
  const productId = param(req, 'productId')
  if (!cache.getProduct(productId)) throw notFound('Product not found')
  await studio.addFavourite(param(req, 'deviceId'), productId)
  res.json({ added: true })
}))

studioRouter.delete('/favourites/:deviceId/:productId', requireAuth, route(async (req, res) => {
  await studio.removeFavourite(param(req, 'deviceId'), param(req, 'productId'))
  res.json({ removed: true })
}))
