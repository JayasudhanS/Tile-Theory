import { randomBytes } from 'node:crypto'
import { desc, eq, inArray } from 'drizzle-orm'
import sharp from 'sharp'
import { db } from '../db/client.js'
import { designs, showroomRooms } from '../db/schema.js'
import { storage } from '../storage/index.js'
import { processImage } from '../assets/images.js'
import * as assetsRepo from '../repo/assets.js'
import * as cache from '../repo/cache.js'
import type { ApiProduct } from '../repo/catalogue.js'
import { generateImage, imageAiStatus, type ReferenceImage } from '../ai/imageGen.js'
import { laidTile, tileReference } from '../ai/mockups.js'
import { renderPanoStage } from '../ai/tileStage.js'
import { finishPanorama, encodeRaw, rollHalf, seamMask, SEAM_REPAIR_PROMPT } from '../ai/panorama.js'
import { enhanceImage } from '../ai/enhance.js'

/*
  ROOMS FROM THE STUDIO, IN TT VIRTUAL SHOWROOM.

  A mockup approved from a Moodboard or from Free Style can join the showroom.
  The person who made it is asked, and chooses the category; saying yes:

    1. copies the approved picture (already enhanced when it was generated)
       into a row of its own, so the room outlives the mockup it came from;
    2. asks the image model for a 360° PANORAMA OF THE SAME ROOM. Reference
       image 1 is the room's TILE LAYOUT drawn here in the equirectangular
       projection (ai/tileStage.ts renderPanoStage) — every tile at its exact
       size, every joint already the right curve — because a model left to
       itself draws a 360° floor of oversized tiles with wandering joints.
       Reference 2 is the approved picture ("what you see here is straight
       ahead"), then each tile's true-scale swatch in board order — so the
       panorama and the picture are one room in one set of tiles;
    3. finishes it like the built-in showroom's (seam closed, poles eased —
       ai/panorama.ts) and enhances it with Real-ESRGAN, wrapping the seam.

  Step 2 takes a minute or two, so it runs in the background, one at a time
  (one GPU, one bill), and the row says where it has got to.
*/

const now = () => new Date().toISOString()
export type ShowroomRoomRow = typeof showroomRooms.$inferSelect

export interface ApiShowroomRoom {
  id: string
  name: string
  category: string
  description: string
  imageKey: string
  panoKey: string | null
  status: 'generating' | 'ready' | 'failed'
  error: string | null
  productIds: string[]
  placements: { surface: string; productId: string; size?: string }[]
  enhanced: boolean
  source: string
  /** The board it was made from, by its stable id — null if none was recorded. */
  boardId: string | null
  /*
    That board, as it is now: resolved by id, never by name. Null when the room
    has no board recorded, or the board has since been deleted — the app says
    which, rather than guessing.
  */
  board: ApiRoomBoard | null
  createdBy: string | null
  createdAt: string
}

export interface ApiRoomBoard {
  id: string
  kind: 'moodboard' | 'freestyle'
  name: string
  /** A moodboard's number (MB-007); Free Style boards have none. */
  number: number | null
  /** The board's tiles, in board order. */
  productIds: string[]
}

type DesignRow = typeof designs.$inferSelect
const boardOf = (d: DesignRow): ApiRoomBoard => ({
  id: d.id, kind: d.kind, name: d.name, number: d.number ?? null,
  productIds: [...new Set((d.items ?? [])
    .map((i) => i as { kind?: string; productId?: string; z?: number })
    .filter((i) => i.kind === 'material' && i.productId)
    .sort((a, b) => (a.z ?? 0) - (b.z ?? 0))
    .map((i) => i.productId!))],
})

export const toApi = (r: ShowroomRoomRow, board: DesignRow | undefined = undefined): ApiShowroomRoom => ({
  id: r.id, name: r.name, category: r.category, description: r.description,
  imageKey: r.imageKey, panoKey: r.panoKey, status: r.status, error: r.error,
  productIds: r.productIds, placements: r.placements, enhanced: r.enhanced,
  source: r.source, boardId: r.boardId, board: board ? boardOf(board) : null,
  createdBy: r.createdBy, createdAt: r.createdAt,
})

export async function listRooms(): Promise<ApiShowroomRoom[]> {
  const rows = await db.select().from(showroomRooms).orderBy(desc(showroomRooms.createdAt))
  /* Each room's board in one query, by id. */
  const ids = [...new Set(rows.map((r) => r.boardId).filter((x): x is string => Boolean(x)))]
  const boards = ids.length ? await db.select().from(designs).where(inArray(designs.id, ids)) : []
  const byId = new Map(boards.map((b) => [b.id, b]))
  return rows.map((r) => toApi(r, r.boardId ? byId.get(r.boardId) : undefined))
}

export async function getRoom(id: string): Promise<ShowroomRoomRow | undefined> {
  const [row] = await db.select().from(showroomRooms).where(eq(showroomRooms.id, id)).limit(1)
  return row
}

/** Deletes a room and both its pictures. */
export async function deleteRoom(id: string): Promise<ShowroomRoomRow | undefined> {
  const row = await getRoom(id)
  if (!row) return undefined
  await db.delete(showroomRooms).where(eq(showroomRooms.id, id))
  await assetsRepo.deleteAssetByKey(row.imageKey)
  if (row.panoKey) await assetsRepo.deleteAssetByKey(row.panoKey)
  return row
}

/*
  A NEW ROOM, from an approved mockup picture. The picture is copied, never
  shared: the mockup can be deleted on its own without blanking the room.
*/
export async function createRoom(input: {
  name: string
  category: string
  description: string
  imageKey: string
  productIds: string[]
  placements: { surface: string; productId: string; size?: string }[]
  source: string
  boardId: string | null
  createdBy: string
}): Promise<ShowroomRoomRow> {
  const original = await storage.get(`${input.imageKey}/full.webp`)
  if (!original) throw new Error('The approved picture could not be found.')
  const processed = await processImage(original, 'room', 'showroom-room', { minLongSide: 512 })
  const asset = await assetsRepo.recordAsset(processed, 'room', 'showroom-room')

  const row: ShowroomRoomRow = {
    id: `sr-${randomBytes(5).toString('hex')}`,
    name: input.name.trim().slice(0, 160) || 'Studio room',
    category: input.category.trim().slice(0, 80),
    description: input.description.trim().slice(0, 1200),
    imageKey: asset.storageKey,
    panoKey: null,
    status: 'generating',
    error: null,
    productIds: input.productIds,
    placements: input.placements,
    enhanced: false,
    source: input.source,
    boardId: input.boardId,
    createdBy: input.createdBy,
    createdAt: now(),
    updatedAt: now(),
  }
  await db.insert(showroomRooms).values(row)
  queuePanorama(row.id)
  return row
}

/* ------------------------------------------------------- the 360° job */

let chain: Promise<void> = Promise.resolve()
const queued = new Set<string>()

/** Makes (or remakes) a room's panorama, after any already in hand. */
export function queuePanorama(id: string) {
  if (queued.has(id)) return
  queued.add(id)
  chain = chain.then(() => makePanorama(id)).catch(() => undefined).finally(() => { queued.delete(id) })
}

async function setState(id: string, patch: Partial<ShowroomRoomRow>) {
  await db.update(showroomRooms).set({ ...patch, updatedAt: now() }).where(eq(showroomRooms.id, id))
}

/** A failed room, back in the queue. */
export async function retryPanorama(id: string) {
  await setState(id, { status: 'generating', error: null })
  queuePanorama(id)
}

/*
  Only the 2.x OpenAI image models draw a 2:1 picture; anything else would be
  cropped or padded into something that is not a panorama at all. The mock
  provider is let through so the flow can be tried without a key.
*/
function panoramaProblem(): string | null {
  const s = imageAiStatus()
  if (!s.configured) return `AI is not set up. ${s.problem ?? ''}`.trim()
  if (s.provider === 'mock') return null
  if (s.provider !== 'openai' || !/^gpt-image-(2|[3-9])/.test(s.model ?? '')) {
    return `A 360° room needs an OpenAI gpt-image-2.x model; this server uses ${s.provider ?? 'nothing'} / ${s.model ?? '—'}.`
  }
  return null
}

const PROJECTION = [
  'Produce a single seamless 360-degree equirectangular panorama photograph (2:1), as captured by a professional',
  'interior 360 camera on a tripod at standing eye height (1.5 m) in the middle of the room.',
  'Full sphere: the horizon line is exactly at the vertical middle of the image; the ceiling fills the top band',
  'and the floor fills the bottom band, both with natural equirectangular curvature; vertical lines stay vertical.',
  'The left and right edges of the image are the same direction and must join seamlessly.',
  'Photorealistic, high-end architectural interior photography, natural white balance, no people, no text,',
  'no watermarks, no logos, no visible camera or tripod.',
].join(' ')

function panoramaPrompt(
  row: ShowroomRoomRow,
  placed: { surface: string; product: ApiProduct; size?: string }[],
  laid: Set<string> = new Set(),
): string {
  const tiles = placed.map(({ surface, product, size }, i) =>
    `${i + 1}. "${product.name}" — reference image ${i + 3}, a patch of it laid at true scale: ${surface.toLowerCase()}, ` +
    `${(size ?? product.size).replace(/x/i, ' × ')} mm, ${product.finish} finish. Reproduce its colour, pattern and sheen exactly.` +
    (laid.has(product.id)
      ? ' Its photograph shows it already laid: the tile shape, laying pattern, motif and joints in it ARE the tile — keep them exactly, never re-lay it as plain squares.'
      : ''))
  return [
    'REFERENCE IMAGE 1 IS THE TILE LAYOUT OF THIS ROOM, already drawn as a 360-degree equirectangular panorama:',
    "the room's floor, walls and feature wall laid from the real tiles at their exact sizes, with every joint already",
    'in its correct place and curve for this projection. KEEP IT EXACTLY: do not move, resize, re-grid, recolour or',
    "redraw a single tile or joint line, do not change the horizon, the camera or the room's proportions. The tile",
    'size you see in it is the true size — a 600 mm floor tile stays a 600 mm floor tile all the way round.',
    '',
    'REFERENCE IMAGE 2 IS A FINISHED PHOTOGRAPH OF THIS SAME ROOM. Turn reference image 1 into that room, all the',
    'way round: the same furniture, decor, styling, lighting and time of day, the same window and the same mood.',
    'Straight ahead, at the image centre, is the view in reference image 2, with its feature wall; the rest of the',
    'room — to the sides and behind the camera — continues it naturally in the same style. Add skirting, doors, a',
    'window with daylight, ceiling lights and furniture standing on the tiled floor, but keep most of every tiled',
    'surface in view, and give the tiles photorealistic light, shadow and reflection for their finish.',
    '',
    PROJECTION,
    '',
    "A HUMAN'S VIEW, LIKE GOOGLE STREET VIEW INSIDE A BUILDING: the camera is a person's eye, 1.5 m up, standing in",
    'the middle of an uncluttered floor. Everything has its everyday real-world size seen from there:',
    '- keep a clear area of bare tiled floor at least 2 metres all round the camera — no furniture, no car, no rug',
    '  edge, no plant close by;',
    '- big things (a vehicle, a sofa, a bed, a wardrobe, a kitchen island) stand against a wall or at least 3 metres',
    '  away, never beside or beneath the camera, so none looms or stretches;',
    '- the far left and far right edges of the image are the same place, directly behind the camera: keep them to',
    '  plain wall and floor — no car, furniture, door, window or lamp may be cut by either edge;',
    '- straight lines stay straight, tile joints keep their true size from near to far, and nothing is a fisheye',
    '  distortion or a close-up.',
    '',
    `THE TILES — ${placed.length}, each with its own reference image:`,
    ...tiles,
    '',
    'Never substitute a material, never enlarge or shrink the tiles, never let a joint line wander: the joints in',
    'reference image 1 are the joints of the finished panorama.',
    row.description ? `\nTHE BRIEF THE ROOM WAS MADE FROM: ${row.description}` : '',
  ].join('\n')
}

/*
  WHAT A 360° COSTS. By default a panorama is drawn exactly like a mockup —
  the same IMAGE_AI_MEGAPIXELS and IMAGE_AI_QUALITY, in ONE request — so it
  costs what a mockup costs. The enhancement pipeline then upscales it 2x
  (wrap-aware), which is where the extra sharpness inside the sphere comes from.

    IMAGE_AI_MEGAPIXELS_SHOWROOM   a bigger panorama (7.37 is the largest 2:1)
    IMAGE_AI_QUALITY_SHOWROOM      e.g. high
    SHOWROOM_SEAM_REPAIR=1         a second request that redraws the wrap seam;
                                   without it the free local blending does it
  Each of these raises the price of every 360°.
*/
export function panoramaCost() {
  const mp = Number(process.env.IMAGE_AI_MEGAPIXELS_SHOWROOM)
  const quality = process.env.IMAGE_AI_QUALITY_SHOWROOM?.trim().toLowerCase()
  return {
    megapixels: Number.isFinite(mp) && mp > 0 ? mp : undefined,
    quality: quality || undefined,
    seamRepair: /^(1|true|yes|on)$/i.test(process.env.SHOWROOM_SEAM_REPAIR?.trim() ?? ''),
  }
}

/*
  Redraws the strip around the wrap seam (see ai/panorama.ts). Off unless
  SHOWROOM_SEAM_REPAIR is set — it is a second paid request. Best effort: if
  the model refuses the edit, the panorama is kept as it was and the log says
  so — a seam left to the colour finishing is still a room.
*/
async function repairSeam(picture: Buffer, provider: string): Promise<Buffer> {
  const cost = panoramaCost()
  if (provider !== 'openai' || !cost.seamRepair) return picture
  try {
    const meta = await sharp(picture).metadata()
    const W = meta.width!, H = meta.height!
    const rolled = await rollHalf(await sharp(picture).png().toBuffer())
    const out = await generateImage({
      prompt: SEAM_REPAIR_PROMPT,
      images: [{ data: rolled, mime: 'image/png', label: 'panorama, seam in the middle' }],
      mask: await seamMask(W, H),
      aspect: '2:1',
      megapixels: cost.megapixels,
      quality: cost.quality,
      timeoutMs: Number(process.env.IMAGE_AI_TIMEOUT_MS_SHOWROOM ?? 300_000),
    })
    const fixed = await sharp(out.data).resize(W, H, { fit: 'fill' }).png().toBuffer()
    return await rollHalf(fixed)
  } catch (err) {
    console.warn(`  showroom : seam repair skipped — ${(err as Error).message.split('\n')[0]}`)
    return picture
  }
}

async function makePanorama(id: string) {
  const row = await getRoom(id)
  if (!row || row.status !== 'generating') return
  const t0 = Date.now()
  try {
    const problem = panoramaProblem()
    if (problem) throw new Error(problem)

    const flat = await storage.get(`${row.imageKey}/full.webp`)
    if (!flat) throw new Error('The room picture is missing.')
    const placed: { surface: string; product: ApiProduct; size?: string }[] = []
    for (const pl of row.placements) {
      const product = cache.getProduct(pl.productId)
      if (product) placed.push({ surface: pl.surface, product, size: pl.size })
    }
    const lay = async (surface: string) => {
      const p = placed.find((x) => x.surface === surface)
      return p ? (await laidTile(p.product, p.size)).tile : undefined
    }
    const images: ReferenceImage[] = [
      {
        data: await renderPanoStage({ floor: await lay('Floor'), walls: await lay('Walls'), feature: await lay('Feature wall') }),
        mime: 'image/png',
        label: 'room layout, 360°',
      },
      {
        data: await sharp(flat).resize(1536, 1536, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer(),
        mime: 'image/jpeg',
        label: 'the room, as photographed',
      },
    ]
    const laid = new Set<string>()
    for (const p of placed) {
      const ref = await tileReference(p.product, p.size)
      if (ref.laid) laid.add(p.product.id)
      images.push(ref)
    }

    const generated = await generateImage({
      prompt: panoramaPrompt(row, placed, laid),
      images,
      aspect: '2:1',
      /* The mockup's size and quality unless .env asks for more (see panoramaCost). */
      megapixels: panoramaCost().megapixels,
      quality: panoramaCost().quality,
      timeoutMs: Number(process.env.IMAGE_AI_TIMEOUT_MS_SHOWROOM ?? 300_000),
    })

    /* The wrap seam is redrawn by the model before the colour finishing. */
    const repaired = await repairSeam(generated.data, generated.provider)
    const { raw, seamAfter } = await finishPanorama(repaired)
    const finished = await encodeRaw(raw).png().toBuffer()
    const enhanced = await enhanceImage(finished, { wrap: true })
    const processed = await processImage(enhanced.data, 'pano', 'showroom-360', { minLongSide: 2048 })
    const asset = await assetsRepo.recordAsset(processed, 'pano', 'showroom-360')

    /* Deleted while it was being made: the picture goes too. */
    if (!(await getRoom(id))) { await assetsRepo.deleteAssetByKey(asset.storageKey); return }
    const before = (await getRoom(id))?.panoKey
    await setState(id, { panoKey: asset.storageKey, status: 'ready', error: null, enhanced: enhanced.enhanced })
    if (before && before !== asset.storageKey) await assetsRepo.deleteAssetByKey(before)
    console.log(`  showroom : ${row.name} — 360° ready in ${Math.round((Date.now() - t0) / 1000)}s ` +
      `(${processed.width}×${processed.height}, seam ${seamAfter.toFixed(2)}, ` +
      `${enhanced.enhanced ? 'enhanced' : `not enhanced: ${enhanced.note}`})`)
  } catch (err) {
    const message = (err as Error).message.split('\n')[0] ?? 'The 360° view could not be made.'
    console.warn(`  showroom : ${row.name} — 360° failed: ${message}`)
    /* A remake that fails keeps the 360° the room already had. */
    const now = await getRoom(id)
    if (now) await setState(id, now.panoKey
      ? { status: 'ready', error: `The remake failed: ${message}`.slice(0, 400) }
      : { status: 'failed', error: message.slice(0, 400) })
  }
}

/*
  RE-ENHANCING A 360° ALREADY MADE — free, no AI request.

  Rooms made while Real-ESRGAN was missing were only resized and sharpened.
  The model's own picture was not kept, but the stored 'hd' copy is that
  picture at 2x, so halving it with Lanczos gives back very nearly what the
  model drew; that then goes through the real upscaler. The old picture is
  replaced only when the upscaler actually ran.
*/
export async function reenhanceRoom(id: string): Promise<{ ok: boolean; note: string }> {
  const row = await getRoom(id)
  if (!row?.panoKey || row.status !== 'ready') return { ok: false, note: 'no finished 360°' }
  const hd = await storage.get(`${row.panoKey}/hd.webp`) ?? await storage.get(`${row.panoKey}/full.webp`)
  if (!hd) return { ok: false, note: 'the 360° picture is missing from storage' }
  const meta = await sharp(hd).metadata()
  const W = meta.width!
  /* Back to the size the model drew (at most 3840 across); the upscaler doubles it. */
  const base = Math.min(3840, Math.round(W / 2))
  const source = await sharp(hd, { limitInputPixels: false })
    .resize(base, Math.round(base / 2), { kernel: 'lanczos3', fit: 'fill' }).png().toBuffer()
  const enhanced = await enhanceImage(source, { wrap: true })
  if (enhanced.method !== 'realesrgan') return { ok: false, note: enhanced.note ?? 'Real-ESRGAN did not run' }
  const processed = await processImage(enhanced.data, 'pano', 'showroom-360', { minLongSide: 2048 })
  const asset = await assetsRepo.recordAsset(processed, 'pano', 'showroom-360')
  /* Deleted, or remade, while this ran: leave the room as it now is. */
  const now = await getRoom(id)
  if (!now || now.panoKey !== row.panoKey) { await assetsRepo.deleteAssetByKey(asset.storageKey); return { ok: false, note: 'the room changed meanwhile' } }
  await setState(id, { panoKey: asset.storageKey, enhanced: true })
  await assetsRepo.deleteAssetByKey(row.panoKey)
  return { ok: true, note: `${base}×${base / 2} → ${processed.width}×${processed.height}` }
}

/*
  A restart in the middle of a panorama leaves its row saying 'generating'
  for ever. At boot, those are marked as failed — with a Try again.
*/
export async function recoverInterrupted(): Promise<number> {
  const stuck = await db.select().from(showroomRooms).where(eq(showroomRooms.status, 'generating'))
  for (const r of stuck) {
    /* A remake cut short keeps the 360° it had; a first one is marked to try again. */
    await setState(r.id, r.panoKey
      ? { status: 'ready', error: null }
      : { status: 'failed', error: 'The server restarted while the 360° view was being made. Try again.' })
  }
  return stuck.length
}
