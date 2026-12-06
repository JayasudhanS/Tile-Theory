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
import { lockPicture } from '../ai/mockupPicture.js'
import { renderPanoStage, panoRoomFrom, panoRoomOf, type LaidTile } from '../ai/tileStage.js'
import { finishPanorama, encodeRaw, rollHalf, seamMask, SEAM_REPAIR_PROMPT } from '../ai/panorama.js'
import { enhanceImage, upscalerFor } from '../ai/enhance.js'
import { analyseRoom, type RoomAnalysis } from '../ai/roomAnalysis.js'
import { buildPanoramaBrief, PROMPT_VERSION } from '../ai/panoramaPrompt.js'
import { validatePanorama, VALIDATION_VERSION } from '../ai/panoramaValidate.js'
import * as runs from './panoramaRuns.js'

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
  /** While generating: pending, analysing, reconstructing, validating or retrying. */
  stage: string | null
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
  imageKey: r.imageKey, panoKey: r.panoKey, status: r.status, stage: r.stage ?? null, error: r.error,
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
  /** The room the mockup's layout was drawn in, when it was drawn from one. */
  layoutRoom?: { widthM: number; depthM: number; heightM: number } | null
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
    stage: 'pending',
    layoutRoom: input.layoutRoom ?? null,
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
  await setState(id, { status: 'generating', stage: 'pending', error: null })
  queuePanorama(id)
}

/*
  Which models can draw a 360°. The 2.x OpenAI models take an exact 2:1 size.
  Gemini (Nano Banana) has no 2:1, so it is asked for 16:9 — the nearest it
  draws — and finishPanorama stretches every picture to exact 2:1 and closes
  the wrap seam, as it does for any model. The 1.x OpenAI models take only
  three fixed sizes and stay refused. The mock provider is let through so the
  flow can be tried without a key.
*/
export function panoramaProblem(): string | null {
  const s = imageAiStatus()
  if (!s.configured) return `AI is not set up. ${s.problem ?? ''}`.trim()
  if (s.provider === 'mock' || s.provider === 'gemini') return null
  if (s.provider !== 'openai' || !/^gpt-image-(2|[3-9])/.test(s.model ?? '')) {
    return `A 360° room needs Nano Banana (Gemini) or an OpenAI gpt-image-2.x model; this server uses ${s.provider ?? 'nothing'} / ${s.model ?? '—'}.`
  }
  return null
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

/*
  THE 360° JOB, IN STAGES — each one visible on the room (stage) and kept in
  its run (showroom/panoramaRuns.ts):

    analysing        the approved picture is read: contents, materials,
                     light, rough geometry (ai/roomAnalysis.ts)
    reconstructing   the tile layout is drawn as a 360° in a box of the
                     estimated proportions, and the image model reconstructs
                     the room around the approved picture from it and a
                     brief written for this room (ai/panoramaPrompt.ts)
    validating       the picture is checked against itself and the approved
                     picture (ai/panoramaValidate.ts); a hard failure is
                     REJECTED and, while retries are left (SHOWROOM_360_RETRIES,
                     default 1), tried again as 'retrying'
    then             enhanced (Real-ESRGAN), stored, shown.

  A failure never touches the approved picture: the room keeps it, and a
  remake that fails keeps the 360° it had. A rejected picture is never shown
  in place of a real one.
*/
const maxAttempts = () => 1 + Math.max(0, Math.min(3, Number(process.env.SHOWROOM_360_RETRIES ?? 1) || 0))

class StageError extends Error {
  constructor(readonly category: string, message: string) { super(message) }
}

async function makePanorama(id: string) {
  const row = await getRoom(id)
  if (!row || row.status !== 'generating') return
  const t0 = Date.now()
  let analysis: RoomAnalysis | null = null
  let analysisMs = 0
  let lastFailure = ''

  for (let attempt = 1; attempt <= maxAttempts(); attempt++) {
    const status = imageAiStatus()
    const run = await runs.startRun({ roomId: id, attempt, promptVersion: PROMPT_VERSION, provider: status.provider, model: status.model })
    const timings: Record<string, number> = {}
    try {
      const problem = panoramaProblem()
      if (problem) throw new StageError('setup', problem)

      const flat = await storage.get(`${row.imageKey}/full.webp`)
      if (!flat) throw new StageError('setup', 'The room picture is missing.')

      /* Stages 1–2: read the approved picture (once; a retry reuses it). */
      if (!analysis) {
        await setState(id, { stage: 'analysing' })
        const ta = Date.now()
        analysis = await analyseRoom(flat, { category: row.category, description: row.description })
        analysisMs = Date.now() - ta
        timings.analysing = analysisMs
      } else {
        await setState(id, { stage: 'retrying' })
      }

      /* Stage 3: reconstruct. */
      await setState(id, { stage: 'reconstructing' })
      const tr = Date.now()
      const placed: { surface: string; product: ApiProduct; size?: string }[] = []
      for (const pl of row.placements) {
        const product = cache.getProduct(pl.productId)
        if (product) placed.push({ surface: pl.surface, product, size: pl.size })
      }
      const laidOn = new Map<string, LaidTile>()
      for (const p of placed) if (!laidOn.has(p.surface)) laidOn.set(p.surface, (await laidTile(p.product, p.size)).tile)
      /* The mockup's own room when it is known — the same tiles, the same count; otherwise the estimate. */
      const box = row.layoutRoom ? panoRoomOf(row.layoutRoom) : panoRoomFrom(analysis.geometry)
      const images: ReferenceImage[] = [
        {
          data: await renderPanoStage({ floor: laidOn.get('Floor'), walls: laidOn.get('Walls'), feature: laidOn.get('Feature wall') }, 2048, box),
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
      const motif = new Map<string, { nx: number; ny: number }>()
      for (const p of placed) {
        const ref = await tileReference(p.product, p.size)
        if (ref.laid) laid.add(p.product.id)
        if (ref.motif) motif.set(p.product.id, ref.motif)
        images.push(ref)
      }
      const brief = buildPanoramaBrief({
        category: row.category, description: row.description, analysis, placed, laid, motif, offset: 2,
        room: { widthM: box.halfW * 2, depthM: box.halfD * 2, heightM: box.height, known: Boolean(row.layoutRoom) },
      })
      const cost = panoramaCost()
      const params = {
        aspect: '2:1', megapixels: cost.megapixels ?? null, quality: cost.quality ?? process.env.IMAGE_AI_QUALITY ?? null,
        seamRepair: cost.seamRepair, room: box, references: images.map((i) => i.label),
        analysis: { version: analysis.version, source: analysis.source, model: analysis.model ?? null, note: analysis.note ?? null },
        validation: VALIDATION_VERSION,
      }
      await runs.updateRun(run.id, { prompt: brief.prompt, params, analysis: analysis as unknown as Record<string, unknown> })

      let generated
      try {
        generated = await generateImage({
          prompt: brief.prompt,
          images,
          aspect: '2:1',
          /* The mockup's size and quality unless .env asks for more (see panoramaCost). */
          megapixels: cost.megapixels,
          quality: cost.quality,
          timeoutMs: Number(process.env.IMAGE_AI_TIMEOUT_MS_SHOWROOM ?? 300_000),
        })
      } catch (err) {
        throw new StageError('provider', (err as Error).message)
      }
      const imageCost = runs.imageCostUsd(generated.usage)
      const visionCost = attempt === 1 ? runs.visionCostUsd(analysis.usage) : 0
      await runs.updateRun(run.id, {
        provider: generated.provider,
        model: generated.model,
        usage: {
          ...(generated.usage ?? {}),
          ...(attempt === 1 ? { visionInputTokens: analysis.usage?.inputTokens ?? 0, visionOutputTokens: analysis.usage?.outputTokens ?? 0 } : {}),
        } as Record<string, number>,
        costUsd: imageCost === null ? null : imageCost + (visionCost ?? 0),
      })

      /* Stage 4: seam and projection. The model redraws the seam first when that is switched on. */
      const repaired = await repairSeam(generated.data, generated.provider)
      const { raw, seamBefore, seamAfter } = await finishPanorama(repaired)
      timings.reconstructing = Date.now() - tr

      /* Stage 5: validate. */
      await setState(id, { stage: 'validating' })
      const tv = Date.now()
      const floor = laidOn.get('Floor')
      const validation = await validatePanorama({
        raw,
        /* enhanceImage below always doubles it (up to 7680 px). */
        upscale: Math.min(2, 7680 / raw.width),
        seamRaw: seamBefore,
        original: flat,
        fovDeg: analysis.geometry.fovDeg,
        floorFace: floor
          ? await sharp(floor.face.data, { raw: { width: floor.face.width, height: floor.face.height, channels: 3 } }).png().toBuffer()
          : null,
      })
      timings.validating = Date.now() - tv
      /* The mock's picture is a labelled sample, not a room: it is scored, never rejected. */
      const enforced = generated.provider !== 'mock'
      if (!validation.ok && enforced) {
        lastFailure = validation.failures.join(', ')
        await runs.updateRun(run.id, {
          status: 'rejected',
          failureCategory: validation.failures[0] ?? 'validation',
          error: `Rejected by validation: ${lastFailure}`,
          validation: validation as unknown as Record<string, unknown>,
          timings: { ...timings, total: Date.now() - t0 },
        })
        console.warn(`  showroom : ${row.name} — 360° attempt ${attempt} rejected (${lastFailure}, score ${validation.score})`)
        continue
      }

      /* Enhance and keep. */
      const tf = Date.now()
      const finished = await encodeRaw(raw).png().toBuffer()
      const enhanced = await enhanceImage(finished, { wrap: true, fast: upscalerFor('panorama') === 'fast' })
      /*
        The tiles' own detail, put back from their photographs wherever the
        panorama still shows the layout it was given (ai/tileLock.ts) — at the
        full size it is kept at, so standing in the room and zooming in shows
        the real tile, not an upscaler's idea of one.
      */
      const locked = enforced ? await lockPicture(enhanced.data, placed, { kind: 'pano', room: box }, { wrap: true }) : null
      const processed = await processImage(locked?.data ?? enhanced.data, 'pano', 'showroom-360', { minLongSide: 2048 })
      const asset = await assetsRepo.recordAsset(processed, 'pano', 'showroom-360')
      timings.finishing = Date.now() - tf
      timings.total = Date.now() - t0

      /* Deleted while it was being made: the picture goes too. */
      if (!(await getRoom(id))) {
        await assetsRepo.deleteAssetByKey(asset.storageKey)
        await runs.updateRun(run.id, { status: 'failed', failureCategory: 'removed', error: 'The room was removed while its 360° was being made.', timings })
        return
      }
      const before = (await getRoom(id))?.panoKey
      await setState(id, { panoKey: asset.storageKey, status: 'ready', stage: null, error: null, enhanced: enhanced.enhanced })
      if (before && before !== asset.storageKey) await assetsRepo.deleteAssetByKey(before)
      await runs.updateRun(run.id, {
        status: 'completed',
        panoKey: asset.storageKey,
        timings,
        validation: { ...validation, enforced, enhancedBy: enhanced.method, tileLock: locked ? { coverage: Math.round(locked.coverage * 1000) / 1000, shiftPx: locked.shift } : null } as unknown as Record<string, unknown>,
      })
      console.log(`  showroom : ${row.name} — 360° ready in ${Math.round(timings.total / 1000)}s ` +
        `(${processed.width}×${processed.height}, seam ${seamAfter.toFixed(2)}, score ${validation.score}, ` +
        `analysis ${analysis.source}, ${enhanced.enhanced ? `enhanced: ${enhanced.method}` : `not enhanced: ${enhanced.note}`}` +
        `${locked ? `, tile detail on ${Math.round(locked.coverage * 100)}% of the tiled area` : ''})`)
      return
    } catch (err) {
      const category = err instanceof StageError ? err.category : 'internal'
      const message = (err as Error).message.split('\n')[0] ?? 'The 360° view could not be made.'
      await runs.updateRun(run.id, { status: 'failed', failureCategory: category, error: message.slice(0, 400), timings: { ...timings, total: Date.now() - t0 } })
      console.warn(`  showroom : ${row.name} — 360° failed (${category}): ${message}`)
      await failRoom(id, message)
      return
    }
  }

  /* Every attempt was rejected. */
  await failRoom(id, `The 360° did not pass its quality checks (${lastFailure}). Try again.`)
}

/* A remake that fails keeps the 360° the room already had. */
async function failRoom(id: string, message: string) {
  const now = await getRoom(id)
  if (!now) return
  await setState(id, now.panoKey
    ? { status: 'ready', stage: null, error: `The remake failed: ${message}`.slice(0, 400) }
    : { status: 'failed', stage: null, error: message.slice(0, 400) })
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
      ? { status: 'ready', stage: null, error: null }
      : { status: 'failed', stage: null, error: 'The server restarted while the 360° view was being made. Try again.' })
  }
  return stuck.length
}
