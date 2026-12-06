import { Router, type Request } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { route, param, parseBody, notFound, ApiError } from '../http.js'
import { requireAuth } from '../auth/middleware.js'
import { processImage } from '../assets/images.js'
import * as assetsRepo from '../repo/assets.js'
import { storage } from '../storage/index.js'
import * as rendersRepo from '../repo/renders.js'
import * as admin from '../repo/admin.js'
import * as cache from '../repo/cache.js'
import { imageAiStatus } from '../ai/imageGen.js'
import { record, requireReason } from '../activity.js'
import { enhancerPath } from '../ai/enhance.js'
import { roomFromBrief } from '../ai/roomSpec.js'
import * as showroom from '../showroom/studioRooms.js'
import { makeMockupPicture } from '../ai/mockupPicture.js'
import type { ApiProduct } from '../repo/catalogue.js'

/*
  TT MOODBOARDS — making mockups from a board of tiles.

    GET    /api/ai/status              is image AI set up? (never shows a key)
    POST   /api/renders/room-photo     Try IVA Custom: the client's room photo
    POST   /api/renders/generate       a DRAFT preview from a board
    POST   /api/renders/:id/approve    keep it (Rendered Mockups, or TTMockup) —
                                       and, if asked, add it to TT Virtual Showroom
    DELETE /api/renders/:id            throw a draft away, or delete a kept one
    GET    /api/renders                Rendered Mockups
    GET    /api/renders/:id

  WHO MAY DO WHAT. Anyone signed in can use Free Style and Try IVA Custom. A
  Moodboard's mockups become TTMockup mockups — catalogue content — so making
  and approving those is for admins, as creating the Moodboard itself is.
*/

export const rendersRouter = Router()

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024, files: 1 } })

const isAdmin = (req: Request) => req.user?.role === 'admin'

/*
  A per-person ceiling on generations. Each one is a paid call to the AI
  provider (a few US cents), and a stuck finger on Regenerate should cost a
  handful of them, not hundreds. In memory: a restart forgives, which is fine.
*/
const LIMIT_PER_HOUR = 40
const recent = new Map<string, number[]>()
function checkRate(userId: string) {
  const hourAgo = Date.now() - 60 * 60 * 1000
  const stamps = (recent.get(userId) ?? []).filter((t) => t > hourAgo)
  if (stamps.length >= LIMIT_PER_HOUR) {
    throw new ApiError(429, `That is ${LIMIT_PER_HOUR} mockups in the last hour — the limit that keeps the AI bill sane. Try again shortly.`)
  }
  stamps.push(Date.now())
  recent.set(userId, stamps)
}

/*
  ONE PICTURE AT A TIME, PER PERSON. A second tap on Create while the first is
  still being drawn — or the same request sent again by a flaky connection —
  would buy a second picture nobody asked for. The second is refused while the
  first is in flight; the set empties itself whether the first succeeds or not.
*/
const generating = new Set<string>()

/* Drafts nobody approved, gone after a day with their pictures. */
async function tidyDrafts() {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  for (const row of await rendersRepo.staleDrafts(cutoff)) {
    await rendersRepo.removeRender(row.id)
    await assetsRepo.deleteAssetByKey(row.imageKey)
    if (row.roomImageKey) await assetsRepo.deleteAssetByKey(row.roomImageKey)
  }
}

/* ------------------------------------------------------------------ status */

rendersRouter.get('/ai/status', requireAuth, route(async (_req, res) => {
  /* Whether pictures are being enhanced, so the app can say so honestly. */
  res.json({ ...imageAiStatus(), enhancer: Boolean(enhancerPath()) })
}))

/* ------------------------------------------------------ the client's room */

rendersRouter.post('/renders/room-photo', requireAuth, upload.single('file'), route(async (req, res) => {
  if (!req.file) throw new ApiError(400, 'No photo was uploaded. Send it as "file".')
  let processed
  try {
    /* A phone photo of a room only has to be good enough to work from. */
    processed = await processImage(req.file.buffer, 'room', req.file.originalname, { minLongSide: 800 })
  } catch (err) {
    throw new ApiError(400, (err as Error).message.replace('A mockup picture', 'A room photo'))
  }
  const record = await assetsRepo.recordAsset(processed, 'room', req.file.originalname)
  res.status(201).json({ storageKey: record.storageKey, width: record.width, height: record.height })
}))

/* ---------------------------------------------------------------- generate */

const generateSchema = z.object({
  source: z.enum(['moodboard', 'freestyle', 'iva']),
  productIds: z.array(z.string().min(1).max(64)).min(1, 'Add at least one tile to the board.')
    .max(8, 'Use up to 8 tiles — more than that and the AI starts mixing them up.'),
  description: z.string().max(1200).default(''),
  roomImageKey: z.string().max(200).nullish(),
  boardId: z.string().max(64).nullish(),
  name: z.string().max(160).optional(),
  /* Per tile, the format it is laid in for THIS room ("800x800", mm). The owner
     can set one on the board; without it the catalogue's own is used. */
  sizes: z.record(z.string().max(64), z.string().max(40)).optional(),
  /* Per tile, where the USER put it: Floor, Walls, Feature wall, Left wall, Right wall or Accents.
     Never inferred from board order; a tile with none (and none in the description) is asked about. */
  surfaces: z.record(z.string().max(64), z.string().max(40)).optional(),
  /* The preview this one replaces — Regenerate and Swap tiles clear the old one. */
  replaces: z.string().max(64).nullish(),
})

rendersRouter.post('/renders/generate', requireAuth, route(async (req, res) => {
  const input = parseBody(generateSchema, req.body)
  const user = req.user!
  if (input.source === 'moodboard' && !isAdmin(req)) {
    throw new ApiError(403, 'Only an admin can make mockups from a Moodboard — they go into TTMockup.')
  }
  if (input.source === 'iva' && !input.roomImageKey) {
    throw new ApiError(400, 'Add a photo of the room first — Try IVA Custom builds the mockup on it.')
  }
  if (input.roomImageKey) {
    const problem = await assetsRepo.kindProblem(input.roomImageKey, 'room', 'That room photo was not uploaded here. Upload it again.')
    if (problem) throw new ApiError(400, problem)
  }

  const products = input.productIds.map((id) => cache.getProduct(id))
  const missing = input.productIds.filter((_, i) => !products[i])
  if (missing.length > 0) {
    throw new ApiError(400, `Some tiles on the board are no longer in the showroom (${missing.join(', ')}). Remove them and try again.`)
  }

  if (generating.has(user.id)) {
    throw new ApiError(409, 'A mockup is already being made — wait for it to finish before asking for another.')
  }
  checkRate(user.id)
  generating.add(user.id)
  try {
    await tidyDrafts()

    const { asset, generated, enhanced, placements, scale, texture, tiles } = await makeMockupPicture({
      productIds: input.productIds,
      products: products as ApiProduct[],
      description: input.description,
      roomImageKey: input.roomImageKey,
      sizes: input.sizes,
      surfaces: input.surfaces,
    })

    /*
      EVERY GENERATED PICTURE IS KEPT, in Rendered Mockups, the moment it is
      made — the owner's rule (Nov 2026). There is no preview to approve or
      lose: Regenerate and Swap tiles add another picture beside the last
      one, and anything not wanted is deleted from Rendered Mockups, with a
      reason, like any other showroom content. (`replaces` is still accepted
      from older apps and ignored.)
    */
    const fallbackName = input.source === 'moodboard' ? 'Moodboard mockup'
      : input.source === 'iva' ? 'Try IVA Custom mockup' : 'Free Style mockup'
    const draft = await rendersRepo.createDraft({
      status: 'saved',
      source: input.source,
      imageKey: asset.storageKey,
      roomImageKey: input.roomImageKey ?? null,
      name: input.name?.trim() || fallbackName,
      description: (input.description ?? '').trim(),
      productIds: input.productIds,
      placements,
      boardId: input.boardId ?? null,
      provider: generated.provider,
      createdBy: user.id,
    })
    /* `scale`: the room the picture was drawn to and how many floor tiles it holds, for the app to say. */
    await record(req, {
      action: 'kept', entityType: 'render', entityId: draft.id,
      entityName: `${draft.name} · ${input.source === 'moodboard' ? 'Moodboard' : input.source === 'iva' ? 'Try IVA Custom' : 'Free Style'}`,
    })
    res.status(201).json({ ...draft, sample: generated.provider === 'mock', enhanced: enhanced.enhanced, enhancedBy: enhanced.method, scale, texture, tiles })
  } finally {
    generating.delete(user.id)
  }
}))

/* ----------------------------------------------------------------- approve */

const approveSchema = z.object({
  /* A new name for the picture in Rendered Mockups. */
  name: z.string().trim().max(160).optional(),
  /*
    ALSO ADD IT TO TTMOCKUP — optional, a Moodboard's mockup only, admins only.
    The picture is COPIED there: it stays in Rendered Mockups either way.
  */
  ttmockup: z.object({
    name: z.string().trim().min(1, 'Give the mockup a name.').max(160),
    category: z.string().trim().min(1, 'Choose a category — Living room, Bathroom, Kitchen…').max(80),
    description: z.string().max(4000).optional(),
  }).nullish(),
  /*
    YES TO THE SHOWROOM — asked of the person approving, never assumed. With a
    category it becomes a room in TT Virtual Showroom, its 360° made in the
    background (showroom/studioRooms.ts). Left out, nothing goes there.
  */
  showroom: z.object({
    category: z.string().trim().min(1, 'Choose where it goes in the showroom.').max(80),
    name: z.string().trim().max(160).optional(),
  }).nullish(),
})

/* The approved room, into TT Virtual Showroom — if the person said yes. */
async function addToShowroom(
  req: Request,
  render: NonNullable<Awaited<ReturnType<typeof rendersRepo.getRender>>>,
  ask: { category: string; name?: string },
  fallbackName: string,
) {
  const room = await showroom.createRoom({
    name: ask.name || fallbackName,
    category: ask.category,
    description: render.description,
    imageKey: render.imageKey,
    productIds: render.productIds.filter((id) => cache.getProduct(id)),
    placements: render.placements.filter((pl) => cache.getProduct(pl.productId)),
    source: render.source,
    boardId: render.boardId,
    createdBy: req.user!.id,
    /* Drawn from a tile layout (no client photo): the 360° is drawn in that same room. */
    layoutRoom: render.roomImageKey ? null : (({ widthM, depthM, heightM }) => ({ widthM, depthM, heightM }))(roomFromBrief(render.description)),
  })
  await record(req, {
    action: 'created', entityType: 'showroom', entityId: room.id,
    entityName: `${room.name} · ${room.category} (AI room, from ${render.source === 'moodboard' ? 'a moodboard' : 'Free Style'})`,
  })
  return room.id
}

/*
  ONE APPROVAL PER PREVIEW. A double tap — or a retried request on a flaky
  connection — must not make two mockups and two showroom rooms from one
  picture. The status check below catches a second approval that arrives
  after the first finished; this catches one that arrives while it runs.
*/
const approving = new Set<string>()

rendersRouter.post('/renders/:id/approve', requireAuth, route(async (req, res) => {
  const renderId = param(req, 'id')
  if (approving.has(renderId)) throw new ApiError(409, 'That preview is already being approved.')
  approving.add(renderId)
  try {
    await approveRender(req, res, renderId)
  } finally {
    approving.delete(renderId)
  }
}))

async function approveRender(req: Request, res: import('express').Response, renderId: string) {
  const input = parseBody(approveSchema, req.body)
  let render = await rendersRepo.getRender(renderId)
  if (!render) throw notFound('That mockup is gone — generate it again.')
  if (render.createdBy !== req.user!.id && !isAdmin(req)) throw new ApiError(403, 'That mockup belongs to someone else.')
  /*
    A 360° ROOM IN TT VIRTUAL SHOWROOM IS FOR MOODBOARDS ONLY — showroom
    content, made by admins. Free Style and Try IVA Custom are a salesperson's
    work with one client: their pictures stay in Rendered Mockups.
  */
  if (input.showroom && render.source !== 'moodboard') {
    throw new ApiError(400, 'Only a Moodboard mockup can become a 360° room in TT Virtual Showroom.')
  }
  if (input.showroom && !isAdmin(req)) throw new ApiError(403, 'Only an admin can add a room to TT Virtual Showroom.')
  if (input.ttmockup && render.source !== 'moodboard') {
    throw new ApiError(400, 'Only a Moodboard mockup can be added to TTMockup.')
  }
  if (input.ttmockup && !isAdmin(req)) throw new ApiError(403, 'Only an admin can add a mockup to TTMockup.')

  /* Older apps approved a preview to keep it. It is already kept; this names it. */
  if (render.status === 'draft' || (input.name && input.name !== render.name)) {
    await rendersRepo.markSaved(render.id, input.name || render.name || 'Mockup')
    render = (await rendersRepo.getRender(renderId))!
  }

  /*
    TTMOCKUP, when asked: a mockup there with the board's tiles as its "tiles
    used", so its Details and More details work straight away — holding its
    OWN copy of the picture, so deleting either leaves the other.
  */
  /* Once each: a mockup or a room that is still there is not made again. */
  if (input.ttmockup && render.mockupId && cache.getRoom(render.mockupId)) {
    throw new ApiError(409, 'This picture is already in TTMockup.')
  }
  if (input.showroom && render.showroomRoomId && await showroom.getRoom(render.showroomRoomId)) {
    throw new ApiError(409, 'This picture already has a room in TT Virtual Showroom.')
  }

  let mockupId: string | null = null
  if (input.ttmockup) {
    const original = await storage.get(`${render.imageKey}/full.webp`)
    if (!original) throw new ApiError(404, 'The picture for that mockup is missing.')
    const copy = await assetsRepo.recordAsset(
      await processImage(original, 'room', 'ttmockup-from-render', { minLongSide: 512 }), 'room', 'ttmockup-from-render')
    const room = await admin.createRoom({
      name: input.ttmockup.name,
      category: input.ttmockup.category,
      description: input.ttmockup.description ?? render.description,
      productIds: render.productIds.filter((id) => cache.getProduct(id)),
    })
    await assetsRepo.attachRoomRender(room.id, copy.storageKey)
    await cache.refresh()
    await record(req, {
      action: 'created', entityType: 'mockup', entityId: room.id,
      entityName: `${room.name} · ${room.category} (AI, from a moodboard)`,
    })
    mockupId = room.id
    await rendersRepo.setSentTo(render.id, { mockupId })
  }

  const showroomRoomId = input.showroom
    ? await addToShowroom(req, render, input.showroom, input.ttmockup?.name || render.name || 'Studio room')
    : null
  if (showroomRoomId) await rendersRepo.setSentTo(render.id, { showroomRoomId })
  render = (await rendersRepo.getRender(renderId))!
  res.json({ destination: 'rendered', render: rendersRepo.toApiRender(render), mockupId, showroomRoomId })
}

/* ------------------------------------------------------------ read, delete */

rendersRouter.get('/renders', requireAuth, route(async (_req, res) => {
  res.json(await rendersRepo.listSaved())
}))

rendersRouter.get('/renders/:id', requireAuth, route(async (req, res) => {
  const row = await rendersRepo.getRender(param(req, 'id'))
  if (!row) throw notFound('Mockup not found')
  res.json(rendersRepo.toApiRender(row))
}))

rendersRouter.delete('/renders/:id', requireAuth, route(async (req, res) => {
  const row = await rendersRepo.getRender(param(req, 'id'))
  if (!row) throw notFound('Mockup not found')
  if (row.createdBy !== req.user!.id && !isAdmin(req)) {
    throw new ApiError(403, 'Only the person who made this mockup, or an admin, can delete it.')
  }
  /* A draft is a preview being thrown away; a KEPT mockup is showroom
     content, and removing it needs a reason like everything else. */
  const reason = row.status === 'saved' ? requireReason(req, 'deleting this rendered mockup') : null
  await rendersRepo.removeRender(row.id)
  await assetsRepo.deleteAssetByKey(row.imageKey)
  /* The room photo is shared by every render made from it; it goes with the last. */
  if (row.roomImageKey) await assetsRepo.deleteAssetByKey(row.roomImageKey)
  if (row.status === 'saved') {
    await record(req, { action: 'deleted', entityType: 'render', entityId: row.id, entityName: row.name, reason })
  }
  res.json({ deleted: true })
}))
