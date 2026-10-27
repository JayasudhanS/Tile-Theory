import { Router, type Request } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { route, param, parseBody, notFound, ApiError } from '../http.js'
import { requireAuth } from '../auth/middleware.js'
import { processImage } from '../assets/images.js'
import * as assetsRepo from '../repo/assets.js'
import * as rendersRepo from '../repo/renders.js'
import * as admin from '../repo/admin.js'
import * as cache from '../repo/cache.js'
import { generateImage, imageAiStatus, ImageAiError, type ReferenceImage, type GenerateRequest } from '../ai/imageGen.js'
import { buildPrompt, placementsFor, roomReference, stageReference, tileReference } from '../ai/mockups.js'
import { record, requireReason } from '../activity.js'
import { enhanceImage, enhancerPath } from '../ai/enhance.js'
import * as showroom from '../showroom/studioRooms.js'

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

    /* Only sizes for tiles actually on the board count, and only ones that read
       as a tile size — anything else falls back to the catalogue's own. */
    const chosen: Record<string, string> = {}
    for (const id of input.productIds) {
      const v = input.sizes?.[id]
      if (v !== undefined) chosen[id] = v
    }
    const placements = placementsFor(input.productIds, chosen)
    const images: ReferenceImage[] = []
    /* 3:2, the proportion the reference visualisations are made in and the one
       a share lays out best; a room photo overrides it with its own shape. */
    let aspect: GenerateRequest['aspect'] = '3:2'
    const placed = placements.map((pl, i) => ({ surface: pl.surface, product: products[i]!, size: pl.size }))
    /*
      REFERENCE IMAGE 1 IS THE ROOM: the client's own photograph, or — for a
      room the AI invents — the tile layout drawn to exact scale from the
      board's tiles (ai/tileStage.ts), so the grid size and every spot on the
      tiles are fixed before the model starts. The first image is the one these
      models keep most faithfully.
    */
    if (input.roomImageKey) {
      const room = await roomReference(input.roomImageKey)
      images.push(room.ref)
      aspect = room.aspect
    } else {
      images.push(await stageReference(placed))
    }
    /*
      Then each tile's swatch in BOARD ORDER, laid at the size chosen for this
      room — so the floor tile comes straight after the room.
    */
    const drawnTiles: string[] = []
    const laidTiles: string[] = []
    for (const [i, p] of products.entries()) {
      const ref = await tileReference(p!, placements[i]!.size)
      if (ref.drawn) drawnTiles.push(p!.id)
      if (ref.laid) laidTiles.push(p!.id)
      images.push(ref)
    }

    const prompt = buildPrompt({
      description: input.description ?? '',
      placed,
      hasRoom: Boolean(input.roomImageKey),
      stage: !input.roomImageKey,
      drawnTiles,
      laidTiles,
    })

    let generated
    try {
      generated = await generateImage({ prompt, images, aspect })
    } catch (err) {
      if (err instanceof ImageAiError) throw new ApiError(err.status, err.message)
      throw err
    }

    /*
      ENHANCED, then CHECKED BEFORE IT IS KEPT. Every generated picture goes
      through Real-ESRGAN (ai/enhance.ts) — 4x on the GPU, back down to 2x —
      so a mockup shown full screen on an iPad keeps its grout lines and
      veining crisp. If the enhancer is missing or fails, the model's own
      picture is kept and the log says why. What comes back must still be a
      real picture of a usable size; a truncated or empty reply is the
      provider's failure, said as one, never stored as a mockup.
    */
    const enhanced = generated.provider === 'mock'
      ? { data: generated.data, enhanced: false, method: null, note: 'sample picture' }
      : await enhanceImage(generated.data, { maxLongSide: 3840 })
    if (!enhanced.enhanced && generated.provider !== 'mock') console.warn(`  enhance  : mockup kept unenhanced — ${enhanced.note}`)
    else if (enhanced.method) console.log(`  enhance  : mockup ${enhanced.method === 'realesrgan' ? 'upscaled with Real-ESRGAN' : 'sharpened'}`)
    let processed
    try {
      processed = await processImage(enhanced.data, 'room', 'ai-mockup', { minLongSide: 512 })
    } catch (err) {
      console.warn(`  image ai : unusable picture from ${generated.provider}/${generated.model} — ${(err as Error).message}`)
      throw new ApiError(502, 'The AI sent back a picture that could not be used. Try again.')
    }
    const asset = await assetsRepo.recordAsset(processed, 'room', 'ai-mockup')

    /* Regenerate / Swap: the preview being replaced goes, if it is still a draft. */
    if (input.replaces) {
      const old = await rendersRepo.getRender(input.replaces)
      if (old && old.status === 'draft' && (old.createdBy === user.id || isAdmin(req))) {
        await rendersRepo.removeRender(old.id)
        await assetsRepo.deleteAssetByKey(old.imageKey)
      }
    }

    const draft = await rendersRepo.createDraft({
      source: input.source,
      imageKey: asset.storageKey,
      roomImageKey: input.roomImageKey ?? null,
      name: input.name?.trim() ?? '',
      description: (input.description ?? '').trim(),
      productIds: input.productIds,
      placements,
      boardId: input.boardId ?? null,
      provider: generated.provider,
      createdBy: user.id,
    })
    res.status(201).json({ ...draft, sample: generated.provider === 'mock', enhanced: enhanced.enhanced, enhancedBy: enhanced.method })
  } finally {
    generating.delete(user.id)
  }
}))

/* ----------------------------------------------------------------- approve */

const approveSchema = z.object({
  name: z.string().trim().max(160).optional(),
  category: z.string().trim().max(80).optional(),
  description: z.string().max(4000).optional(),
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
  const render = await rendersRepo.getRender(renderId)
  if (!render) throw notFound('That preview is gone — generate it again.')
  if (render.createdBy !== req.user!.id && !isAdmin(req)) throw new ApiError(403, 'That preview belongs to someone else.')
  if (render.status !== 'draft') throw new ApiError(409, 'That mockup is already saved.')
  /* Try IVA Custom is the client's own room — not a room for the showroom. */
  if (input.showroom && render.source === 'iva') {
    throw new ApiError(400, "A Try IVA Custom mockup is the client's own room, so it does not go into the showroom.")
  }

  /*
    A MOODBOARD'S MOCKUP GOES TO TTMOCKUP — with the board's tiles as its
    "tiles used", so its Details and More details work straight away. The
    render row goes; its picture now belongs to the mockup.
  */
  if (render.source === 'moodboard') {
    if (!isAdmin(req)) throw new ApiError(403, 'Only an admin can add a mockup to TTMockup.')
    if (!input.name) throw new ApiError(400, 'Give the mockup a name.')
    if (!input.category) throw new ApiError(400, 'Choose a category — Living room, Bathroom, Kitchen…')
    const room = await admin.createRoom({
      name: input.name,
      category: input.category,
      description: input.description ?? render.description,
      productIds: render.productIds.filter((id) => cache.getProduct(id)),
    })
    /* Copied into the showroom BEFORE the render row goes — it reads from it. */
    const showroomRoomId = input.showroom ? await addToShowroom(req, render, input.showroom, input.name) : null
    await assetsRepo.attachRoomRender(room.id, render.imageKey)
    await rendersRepo.removeRender(render.id)
    await cache.refresh()
    await record(req, {
      action: 'created', entityType: 'mockup', entityId: room.id,
      entityName: `${room.name} · ${room.category} (AI, from a moodboard)`,
    })
    res.json({ destination: 'ttmockup', mockupId: room.id, showroomRoomId })
    return
  }

  const fallback = render.source === 'iva' ? 'Try IVA Custom mockup' : 'Free Style mockup'
  const saved = await rendersRepo.markSaved(render.id, input.name || render.name || fallback)
  await record(req, {
    action: 'kept', entityType: 'render', entityId: render.id,
    entityName: `${saved?.name ?? fallback} · ${render.source === 'iva' ? 'Try IVA Custom' : 'Free Style'}`,
  })
  const showroomRoomId = input.showroom
    ? await addToShowroom(req, render, input.showroom, saved?.name ?? fallback)
    : null
  res.json({ destination: 'rendered', render: saved, showroomRoomId })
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
