import { randomBytes } from 'node:crypto'
import { desc, eq } from 'drizzle-orm'
import sharp from 'sharp'
import { db } from '../db/client.js'
import { showroomRooms } from '../db/schema.js'
import { storage } from '../storage/index.js'
import { processImage } from '../assets/images.js'
import * as assetsRepo from '../repo/assets.js'
import * as cache from '../repo/cache.js'
import type { ApiProduct } from '../repo/catalogue.js'
import { generateImage, imageAiStatus, type ReferenceImage } from '../ai/imageGen.js'
import { tileReference } from '../ai/mockups.js'
import { finishPanorama, encodeRaw } from '../ai/panorama.js'
import { enhanceImage } from '../ai/enhance.js'

/*
  ROOMS FROM THE STUDIO, IN TT VIRTUAL SHOWROOM.

  A mockup approved from a Moodboard or from Free Style can join the showroom.
  The person who made it is asked, and chooses the category; saying yes:

    1. copies the approved picture (already enhanced when it was generated)
       into a row of its own, so the room outlives the mockup it came from;
    2. asks the image model for a 360° PANORAMA OF THE SAME ROOM — the approved
       picture is reference image 1, with "what you see here is straight ahead,
       exactly as photographed", and each tile's true-scale swatch after it, in
       board order, so the panorama and the picture are one room in one set of
       tiles;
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
  createdBy: string | null
  createdAt: string
}

export const toApi = (r: ShowroomRoomRow): ApiShowroomRoom => ({
  id: r.id, name: r.name, category: r.category, description: r.description,
  imageKey: r.imageKey, panoKey: r.panoKey, status: r.status, error: r.error,
  productIds: r.productIds, placements: r.placements, enhanced: r.enhanced,
  source: r.source, createdBy: r.createdBy, createdAt: r.createdAt,
})

export async function listRooms(): Promise<ApiShowroomRoom[]> {
  const rows = await db.select().from(showroomRooms).orderBy(desc(showroomRooms.createdAt))
  return rows.map(toApi)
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

function panoramaPrompt(row: ShowroomRoomRow, placed: { surface: string; product: ApiProduct; size?: string }[]): string {
  const tiles = placed.map(({ surface, product, size }, i) =>
    `${i + 1}. "${product.name}" — reference image ${i + 2}, laid at true scale: ${surface.toLowerCase()}, ` +
    `${(size ?? product.size).replace(/x/i, ' × ')} mm, ${product.finish} finish. Reproduce its colour, pattern and sheen exactly.`)
  return [
    'REFERENCE IMAGE 1 IS A FINISHED PHOTOGRAPH OF THIS ROOM. Make the 360-degree panorama of EXACTLY THE SAME ROOM:',
    'the same architecture, ceiling, windows and doors, the same furniture, decor and styling, the same lighting and',
    'time of day, and the same tiles on the same surfaces at the same size.',
    'Straight ahead, at the image centre, is precisely the view in reference image 1, as photographed. The rest of the',
    'room — to the sides and behind the camera — continues it naturally in the same style and finish, with the same',
    'tiles carrying on across the floor and the walls, so that turning round feels like standing in that photograph.',
    '',
    PROJECTION,
    '',
    `THE TILES — ${placed.length}, each with its own reference image:`,
    ...tiles,
    '',
    'The tiles are the hero material and must look like real porcelain or ceramic at true scale: clean straight',
    'grout joints of 2–3 mm, a consistent tile size across each whole surface, correct perspective, realistic',
    'reflections for the finish — never a stretched or blurred texture, never a substitute material.',
    row.description ? `\nTHE BRIEF THE ROOM WAS MADE FROM: ${row.description}` : '',
  ].join('\n')
}

async function makePanorama(id: string) {
  const row = await getRoom(id)
  if (!row || row.status === 'ready') return
  const t0 = Date.now()
  try {
    const problem = panoramaProblem()
    if (problem) throw new Error(problem)

    const flat = await storage.get(`${row.imageKey}/full.webp`)
    if (!flat) throw new Error('The room picture is missing.')
    const images: ReferenceImage[] = [{
      data: await sharp(flat).resize(1536, 1536, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer(),
      mime: 'image/jpeg',
      label: 'the room, as photographed',
    }]
    const placed: { surface: string; product: ApiProduct; size?: string }[] = []
    for (const pl of row.placements) {
      const product = cache.getProduct(pl.productId)
      if (!product) continue
      placed.push({ surface: pl.surface, product, size: pl.size })
      images.push(await tileReference(product, pl.size))
    }

    const generated = await generateImage({
      prompt: panoramaPrompt(row, placed),
      images,
      aspect: '2:1',
      /* 3824x1904, the largest 2:1 the model allows — inside a sphere the view
         is a fraction of this, so every pixel is spent. */
      megapixels: 7.37,
      quality: 'high',
      timeoutMs: Number(process.env.IMAGE_AI_TIMEOUT_MS_SHOWROOM ?? 300_000),
    })

    const { raw, seamAfter } = await finishPanorama(generated.data)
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
    if (await getRoom(id)) await setState(id, { status: 'failed', error: message.slice(0, 400) })
  }
}

/*
  A restart in the middle of a panorama leaves its row saying 'generating'
  for ever. At boot, those are marked as failed — with a Try again.
*/
export async function recoverInterrupted(): Promise<number> {
  const result = await db.update(showroomRooms)
    .set({ status: 'failed', error: 'The server restarted while the 360° view was being made. Try again.', updatedAt: now() })
    .where(eq(showroomRooms.status, 'generating'))
  return result.rowsAffected ?? 0
}
