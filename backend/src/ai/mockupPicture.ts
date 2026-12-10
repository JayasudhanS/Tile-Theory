import sharp from 'sharp'
import { ApiError } from '../http.js'
import { processImage } from '../assets/images.js'
import * as assetsRepo from '../repo/assets.js'
import type { ApiProduct } from '../repo/catalogue.js'
import { generateImage, imageAiStatus, ImageAiError, type ReferenceImage, type GenerateRequest } from './imageGen.js'
import { buildPrompt, resolvePlacements, roomReference, stageReference, surfacesFor, tileReference } from './mockups.js'
import { aiUpscaleMinScale, enhanceImage, upscalerFor } from './enhance.js'
import { floorCount, roomFromBrief, tileSizeFromBrief, type RoomSpec } from './roomSpec.js'
import { renderLayers, sizeOf, type StageLayers, type StageRoom, type StageSurfaces, type StageView } from './tileStage.js'
import { keepHistory } from './history.js'
import { compositeTiles, repaintAt, type PaintPlan } from './tileComposite.js'
import { surfaceMasks, labelKindName, type SurfaceMasks } from './surfaceMasks.js'
import { costFromUsage } from './imageConfig.js'
import { lockTiles } from './tileLock.js'
import { inferTileSize, tileRulebook } from './tileRules.js'

/*
  ONE MOCKUP PICTURE, MADE — the work behind POST /api/renders/generate,
  shared with the 360° evaluation suite (scripts/eval-360.ts) so a test room
  is made exactly the way a salesperson's is, never by a look-alike copy.
  The route keeps everything about WHO may ask and the draft it records;
  this is only the picture: references, brief, the model, enhancement and
  the stored asset.
*/

/** What the picture was drawn to: the room, and how many floor tiles it holds. */
export interface MockupScale {
  room: { widthM: number; depthM: number; heightM: number; label: string; stated: boolean }
  floor: { size: string; across: number; deep: number; total: number } | null
}

/*
  The longest side a mockup is kept at: 4K (3840), the 'room' recipe in
  assets/images.ts. MOCKUP_LONG_SIDE in .env lowers it (2400 was the old size)
  for a machine without a GPU, where Real-ESRGAN is slow.
*/
const keptLongSide = () => {
  const v = Number(process.env.MOCKUP_LONG_SIDE)
  return Number.isFinite(v) && v >= 1024 ? Math.min(3840, v) : 3840
}

/*
  ON unless TILE_COMPOSITE says off. This is the step that puts the REAL tile
  texture into the picture: the model's own tiles are always an approximation
  (it redraws veining from memory), so without it the final render never shows
  the product. It costs one small vision call for the surface masks (~$0.005).
*/
export const compositeOn = () => !/^(0|off|false|no)$/i.test(process.env.TILE_COMPOSITE?.trim() ?? '')

/** How the real tile texture reached the final picture — returned with every mockup, and logged. */
export interface TextureStatus {
  method: 'composite' | 'lock' | 'none'
  /** Share of the tiled area showing the real texture, 0–1. */
  coverage: number
  /** Why the real texture is not (fully) there, in words — set whenever method is not 'composite'. */
  reason?: string
}

/*
  The exact tiles painted into the picture (ai/tileComposite.ts): the layout's
  planes lined up with the picture and repainted, lit by the picture's light,
  furniture left alone. Null when it is off or could not line up safely —
  then the picture is kept as drawn.
*/
/*
  THE SIZE THE COMPOSITE DECIDES AT. The composite works out where the true
  tiles go and under what light (the PaintPlan); the tiles themselves are
  painted afterwards at 4K from the product photographs (repaintAt), which
  scales the plan up. So a native 2K picture is analysed at Nano Banana's 1K
  size, exactly like a 1K one: deciding at 2K took 28.6 s against 2–9 s, for
  a plan whose edges, light and sheen are smooth anyway (Nov 2026 2K test).
  COMPOSITE_LONG_SIDE in .env changes it.
*/
const analysisLongSide = () => {
  const v = Number(process.env.COMPOSITE_LONG_SIDE)
  return Number.isFinite(v) && v >= 640 ? v : 1264
}

export async function compositePicture(
  picture: Buffer,
  placed: { surface: string; product: ApiProduct; size?: string }[],
  room: StageRoom,
  opts: {
    /** Where the masks come from — the vision model, or (offline replay, tests) saved ones. */
    masksFor?: (picture: Buffer) => Promise<SurfaceMasks | null>
    /** Work to do while the mask request is in flight (the full-size tile layer). */
    whileMasks?: () => Promise<void>
  } = {},
): Promise<{ data: Buffer; coverage: number; fit: Record<number, number>; note?: string; skipped?: { object: number; surface: number; colour: number }; plan?: PaintPlan; validation?: { protectedLeak: number; solidLeak: number; protectedPx: number; overruledPx?: number }; ms?: Record<string, number>; masks?: { width: number; height: number; label: Uint8Array; classes?: Uint8Array; found?: string[] }; maskCalls?: number; maskTokens?: { input: number; output: number }; maskModel?: string; analysisPx?: { width: number; height: number }; outlined?: Record<number, number> } | null> {
  if (!compositeOn()) return null
  const askMasks = opts.masksFor ?? surfaceMasks
  try {
    /* A picture larger than the analysis size (a native 2K one) is decided on at that size. */
    const full = await sharp(picture).metadata()
    const long = Math.max(full.width ?? 0, full.height ?? 0)
    const s = long > analysisLongSide() * 1.1 ? analysisLongSide() / long : 1
    const work = s < 1
      ? await sharp(picture).removeAlpha().resize(Math.round(full.width! * s), Math.round(full.height! * s), { kernel: 'lanczos3', fit: 'fill' }).png({ compressionLevel: 1 }).toBuffer()
      : picture
    const { data, info } = await sharp(work).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    if (info.channels !== 3) return null
    const W = info.width, H = info.height
    /*
      The mask request goes out FIRST — it is a network wait — and the layouts
      are drawn while it is in flight. The layout as the model was shown it is
      the reference already rendered for the request (memoised), resized, not
      drawn a second time. Then whatever else can be done before the masks are
      back (the full-size tile layer the 4K repaint needs) is done too.
    */
    const tm = Date.now()
    const masksAsked = askMasks(work)
    const tl = Date.now()
    const layers = renderLayers(await surfacesFor(placed, 1536), { kind: 'flat', room }, W, H, { visibleJoints: true })
    const stage = await sharp((await stageReference(placed, room)).data).resize(W, H, { fit: 'fill' }).removeAlpha().raw().toBuffer()
    const ms: Record<string, number> = { layouts: Date.now() - tl }
    if (opts.whileMasks) await opts.whileMasks()
    const tw = Date.now()
    let masks = await masksAsked
    /* How long the masks were still being waited for once everything else was ready (0 when they came back first). */
    ms['masks.wait'] = Date.now() - tw
    ms.masks = Date.now() - tm
    if (masks?.ms) { ms['masks.request'] = masks.ms.request; ms['masks.parse'] = masks.ms.parse }
    let maskCalls = 1
    const maskTokens = { input: masks?.usage?.input ?? 0, output: masks?.usage?.output ?? 0 }
    if (!masks) return { data: picture, coverage: 0, fit: {}, note: 'no surface masks', ms, maskCalls }
    const tc = Date.now()
    let out = compositeTiles({ data, width: W, height: H }, layers, { data: stage, width: W, height: H }, { masks: masks.label, classes: masks.classes })
    ms.composite = Date.now() - tc
    for (const [k, v] of Object.entries(out.ms ?? {})) ms[`composite.${k}`] = v
    /* Outlines vary between calls (one wall drawn as two, two as one): one more try when walls disagreed. */
    if (!out.applied && /wall|lined up/.test(out.note ?? '')) {
      const t2m = Date.now()
      const again = await askMasks(work)
      maskCalls++
      ms.masksRetry = Date.now() - t2m
      maskTokens.input += again?.usage?.input ?? 0; maskTokens.output += again?.usage?.output ?? 0
      if (again) { masks = again; const t2c = Date.now(); out = compositeTiles({ data, width: W, height: H }, layers, { data: stage, width: W, height: H }, { masks: masks.label, classes: masks.classes }); ms.compositeRetry = Date.now() - t2c }
    }
    const maskInfo = { width: W, height: H, label: masks.label, classes: masks.classes, found: masks.found }
    const maskModel = masks.model
    const analysisPx = { width: W, height: H }
    if (!out.applied) return { data: picture, coverage: 0, fit: out.fit, note: out.note, ms, masks: maskInfo, maskCalls, maskTokens, maskModel, analysisPx, outlined: out.outlined }
    const png = await sharp(out.data, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer()
    if (out.validation && (out.validation.protectedLeak || out.validation.solidLeak)) console.warn(`  tiles    : leakage cleared — ${out.validation.protectedLeak} px on mirrors/glass/fittings, ${out.validation.solidLeak} px on solid objects`)
    return { data: png, coverage: out.coverage, fit: out.fit, skipped: out.skipped, plan: out.plan, validation: out.validation, ms, masks: maskInfo, maskCalls, maskTokens, maskModel, note: out.note, analysisPx, outlined: out.outlined }
  } catch (err) {
    console.warn(`  tiles    : compositing skipped — ${(err as Error).message.split('\n')[0]}`)
    return null
  }
}

export const detailLockOn = () => !/^(0|off|false|no)$/i.test(process.env.TILE_DETAIL_LOCK?.trim() ?? '')

/*
  THE TILES PAINTED AGAIN AT FULL SIZE (ai/tileComposite.ts repaintAt). The
  composite decides at the model's size where the true tiles go and under
  what light; the picture is then enlarged; and the tiles are painted a
  second time at the enlarged size, from the product photographs — so the
  upscaler never gets the last word on a tile's design. Anything that goes
  wrong leaves the enlarged picture as it is.
*/
export async function repaintPicture(
  enlarged: Buffer,
  placed: { surface: string; product: ApiProduct; size?: string }[],
  room: StageRoom,
  plan: PaintPlan,
  ready?: StageLayers,
): Promise<{ data: Buffer; painted: number } | null> {
  try {
    const { data, info } = await sharp(enlarged).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    if (info.channels !== 3) return null
    /* Faces kept at 2048 px — the textures' own resolution — so a near tile at 4K has real detail to show. Drawn in advance when it can be. */
    const layers = ready && ready.width === info.width && ready.height === info.height ? ready : await fullSizeLayers(placed, room, info.width, info.height)
    const out = repaintAt({ data, width: info.width, height: info.height }, layers, plan)
    if (!out.painted) return null
    return { data: await sharp(out.data, { raw: { width: info.width, height: info.height, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer(), painted: out.painted }
  } catch (err) {
    console.warn(`  tiles    : full-size repaint skipped — ${(err as Error).message.split('\n')[0]}`)
    return null
  }
}

export async function fullSizeLayers(placed: { surface: string; product: ApiProduct; size?: string }[], room: StageRoom, width: number, height: number): Promise<StageLayers> {
  return renderLayers(await surfacesFor(placed, 2048), { kind: 'flat', room }, width, height, { visibleJoints: true, ss: 1 })
}

/* The size enhanceImage will return for a picture W × H — so the full-size layout can be drawn before it does. */
function enlargedSize(W: number, H: number, maxLongSide: number, maxScale = 4): [number, number] {
  const scale = Math.min(Math.min(4, maxScale), maxLongSide / Math.max(W, H))
  return scale <= 1.05 ? [W, H] : [Math.round(W * scale), Math.round(H * scale)]
}

/*
  THE FINISH, TIMED — from the model's picture to the 4K picture that is kept.

  Two independent jobs run AT ONCE: the picture is enlarged (Real-ESRGAN for a
  1K picture's 3× step; Lanczos for a native 2K picture's 1.5× step — see
  enhance.ts aiUpscaleMinScale), while the surface masks are fetched and the
  composite works out where the true tiles go and under what light (the
  PaintPlan, decided at ~1K whatever the picture's size). The full-size tile
  layer the repaint needs is drawn WHILE THE MASK REQUEST IS IN FLIGHT. Then
  the tiles are painted once, at the enlarged size, from the product
  photographs (repaintAt) — so no upscaler ever touches a tile's design.

  Shared by makeMockupPicture and the offline replay of a saved picture
  (scripts), which passes its own masks so no AI call is made.
*/
export async function finishPicture(
  raw: Buffer,
  placed: { surface: string; product: ApiProduct; size?: string }[],
  room: RoomSpec | null,
  opts: {
    sample?: boolean
    masksFor?: (picture: Buffer) => Promise<SurfaceMasks | null>
    /** The full-size tile layer, already being drawn (see makeMockupPicture); used when its size is right. */
    hiLayers?: Promise<StageLayers | undefined>
  } = {},
) {
  const sample = Boolean(opts.sample)
  let picture = raw
  let lock: { coverage: number; shift: number } | null = null
  let composite: { coverage: number; fit: Record<number, number>; note?: string; outlined?: Record<number, number> } | null = null
  let plan: PaintPlan | undefined
  const stages: Record<string, number> = {}
  let hiLayers: StageLayers | undefined
  const timed = async <T>(name: string, job: Promise<T>): Promise<T> => { const s = Date.now(); try { return await job } finally { stages[name] = Date.now() - s } }
  const meta = await sharp(picture).metadata()
  /* The layout is 3:2; a model that answered in another shape did not keep it. */
  const canComposite = Boolean(room && !sample && meta.width && meta.height && Math.abs(meta.width / meta.height - 1.5) < 0.012)
  const kept = keptLongSide()
  /* Real-ESRGAN for a big step (1K → 4K is 3×), the quick Lanczos way for a small one (native 2K → 4K is 1.5×). */
  const enlarge = async (src: Buffer) => {
    const m = await sharp(src).metadata()
    const step = m.width && m.height ? kept / Math.max(m.width, m.height) : 4
    const small = step <= aiUpscaleMinScale()
    return enhanceImage(src, { maxLongSide: kept, maxScale: 4, fast: upscalerFor('mockup') === 'fast' || small, crisp: small })
  }
  /*
    The full-size tile layer: drawn in advance while the MODEL was drawing
    (opts.hiLayers, see makeMockupPicture) when it is the right size; else
    while the mask request is in flight. It never depends on the masks.
  */
  const whileMasks = async () => {
    if (!meta.width || !meta.height) return
    const [fw, fh] = enlargedSize(meta.width, meta.height, kept)
    const ready = opts.hiLayers ? await opts.hiLayers : undefined
    if (ready && ready.width === fw && ready.height === fh) { hiLayers = ready; return }
    hiLayers = await timed('fullsize-layout', fullSizeLayers(placed, room!, fw, fh))
  }
  const [enhancedRaw, comp] = await Promise.all([
    sample ? Promise.resolve({ data: picture, enhanced: false, method: null, note: 'sample picture' } as Awaited<ReturnType<typeof enhanceImage>>) : timed('enhance', enlarge(picture)),
    canComposite ? timed('masks+composite', compositePicture(picture, placed, room!, { masksFor: opts.masksFor, whileMasks })) : Promise.resolve(null),
  ])
  let enhanced: Awaited<ReturnType<typeof enhanceImage>> = enhancedRaw
  if (comp?.ms) for (const [k, v] of Object.entries(comp.ms)) stages[k] = v
  if (comp && comp.coverage > 0) {
    composite = { coverage: comp.coverage, fit: comp.fit, outlined: comp.outlined, ...(comp.note ? { note: comp.note } : {}) }; plan = comp.plan
  } else if (canComposite) {
    if (comp) composite = { coverage: 0, fit: comp.fit, note: comp.note, outlined: comp.outlined }
    /*
      The older detail lock — ONLY when there were no masks to composite with.
      When masks exist and the composite refused the geometry, the lock (which
      matches the tile's fine marks) has never applied in any measured run
      (0 % every time, Nov 2026) and only cost 3–4 s on the slowest path.
    */
    const noMasks = !comp || comp.note === 'no surface masks'
    const locked = noMasks ? await timed('lock', lockPicture(picture, placed, { kind: 'flat', room: room! })) : null
    if (locked && locked.coverage > 0) { lock = { coverage: locked.coverage, shift: locked.shift }; enhanced = await timed('enhance-again', enlarge(locked.data)) }
  }
  if (!enhanced.enhanced && !sample) console.warn(`  enhance  : mockup kept as drawn — ${enhanced.note}`)
  picture = enhanced.data
  /* The tiles, painted at the final size from the product photographs. */
  let repainted = 0
  if (plan && room) {
    const re = await timed('repaint', repaintPicture(picture, placed, room, plan, hiLayers))
    if (re) { picture = re.data; repainted = re.painted }
    /* Without a full-size repaint the composite's own picture must not be lost: enlarge it instead. */
    else if (comp) { enhanced = await timed('enhance-again', enlarge(comp.data)); picture = enhanced.data }
  }
  return { picture, enhanced, comp, composite, plan, lock, repainted, stages, meta, canComposite }
}

/*
  THE REAL TILES PUT BACK (ai/tileLock.ts) — shared by mockups and 360°s. The
  layers are the room the layout was drawn in, at the picture's own size, from
  each tile's photograph at twice the detail the model was shown. Anything
  that goes wrong here leaves the picture as it was: this step can only add.
*/
export async function lockPicture(
  picture: Buffer,
  placed: { surface: string; product: ApiProduct; size?: string }[],
  view: StageView,
  opts: { wrap?: boolean } = {},
): Promise<{ data: Buffer; coverage: number; shift: number } | null> {
  if (!detailLockOn()) return null
  try {
    const { data, info } = await sharp(picture).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    if (info.channels !== 3) return null
    const surfaces: StageSurfaces = await surfacesFor(placed, 1536)
    const layers = renderLayers(surfaces, view, info.width, info.height)
    const locked = lockTiles({ data, width: info.width, height: info.height }, layers, {
      wrap: opts.wrap,
      /* A 360° spreads the room over far more pixels per degree of view than it has detail for. */
      detail: view.kind === 'pano' ? info.width * 0.002 : undefined,
    })
    if (locked.coverage < 0.01) return { data: picture, coverage: 0, shift: locked.shift }
    const out = await sharp(locked.data, { raw: { width: info.width, height: info.height, channels: 3 } })
      .png({ compressionLevel: 1 }).toBuffer()
    return { data: out, coverage: locked.coverage, shift: locked.shift }
  } catch (err) {
    console.warn(`  tiles    : detail lock skipped — ${(err as Error).message.split('\n')[0]}`)
    return null
  }
}

export async function makeMockupPicture(input: {
  productIds: string[]
  products: ApiProduct[]
  description?: string
  roomImageKey?: string | null
  sizes?: Record<string, string>
  /** Where each tile goes, as the user chose it on the tray: product id → surface. */
  surfaces?: Record<string, string>
}) {
  const t0 = Date.now()
  const products = input.products
  /* Only sizes for tiles actually on the board count, and only ones that read
     as a tile size — anything else falls back to the catalogue's own. */
  const chosen: Record<string, string> = {}
  for (const id of input.productIds) {
    const v = input.sizes?.[id]
    if (v !== undefined) chosen[id] = v
  }
  /*
    WHERE EACH TILE GOES — the user's own choices (the tray, then the brief's
    words), never board order. Nothing is guessed: an unplaced tile, or two
    tiles on one surface, stops here with a question for the user, before a
    paid picture is asked for.
  */
  const resolved = resolvePlacements(input.productIds, chosen, input.surfaces ?? {}, input.description ?? '',
    products.map((p) => ({ name: p.name, code: p.code, category: p.category })))
  /* Never refused: a tile the words left out went where the admin lays it. Logged, never shown on the moodboard. */
  if (resolved.defaulted.length) {
    console.log('  placing  : ' + resolved.defaulted.map((n) => `T${n} ${products[n - 1]?.code} not named — admin default ${resolved.placements[n - 1]!.surface}`).join('; '))
  }
  /*
    A tile size SAID in the brief ("1 x 1 ft tiles") goes on the tile of the
    surface the words name — the floor, or the walls when they say wall.
  */
  const said = tileSizeFromBrief(input.description ?? '')
  if (said) {
    const want = said.surface === 'Walls' ? ['Walls', 'Feature wall', 'Left wall', 'Right wall'] : ['Floor']
    const target = resolved.placements.find((p) => want.includes(p.surface))
    if (target) target.size = said.size
  }
  const placements = resolved.placements
  /* 3:2, the proportion the reference visualisations are made in and the one
     a share lays out best; a room photo overrides it with its own shape. */
  let aspect: GenerateRequest['aspect'] = '3:2'
  /* A tile with no readable size is laid at the standard size for its kind and surface — the layout and the brief draw the same one. */
  const placed = placements.map((pl, i) => {
    const product = products[i]!
    const size = pl.size ?? (sizeOf(product.size) ? undefined : inferTileSize(product, pl.surface, input.description ?? '').size)
    return { surface: pl.surface, product, size }
  })
  /*
    THE ROOM'S SIZE comes from the brief (ai/roomSpec.ts) — "10 x 10 ft" — or
    is the usual size of that kind of room. The layout is drawn in exactly
    that room, so a 1 ft tile in a 10 x 10 ft room is ten across and ten deep
    before the model has drawn anything. A client's own photograph is its own
    room: nothing is assumed about it.
  */
  const room: RoomSpec | null = input.roomImageKey ? null : roomFromBrief(input.description ?? '')

  /*
    REFERENCE IMAGE 1 IS THE ROOM: the client's own photograph, or — for a
    room the AI invents — the tile layout drawn to exact scale from the
    board's tiles (ai/tileStage.ts), so the grid size and every spot on the
    tiles are fixed before the model starts. The first image is the one these
    models keep most faithfully. Then each tile's swatch in BOARD ORDER, laid
    at the size chosen for this room — so the floor tile comes straight after
    the room. All of them are made at once.
  */
  const [first, ...swatches] = await Promise.all([
    input.roomImageKey ? roomReference(input.roomImageKey) : stageReference(placed, room!).then((ref) => ({ ref, aspect })),
    ...products.map((p, i) => tileReference(p!, placements[i]!.size)),
  ])
  aspect = first.aspect
  /*
    ONE REFERENCE PER TILE, EACH WITH ITS OWN ID. T1, T2, … is the tile's
    place on the board, with its product code, and it is the same ID in the
    reference's label, the brief and the result — so with five or eight tiles
    the model is never left to match pictures to tiles by order alone. Each
    reference is a COPY of the cached one, so a label can never leak from one
    board's request into another's.
  */
  const refIds = products.map((p, i) => `T${i + 1} · ${p.code}`)
  const tileRefs = swatches.map((ref, i) => ({ ...ref, label: `tile ${refIds[i]} "${products[i]!.name}" — for ${placements[i]!.surface.toLowerCase()}` }))
  const images: ReferenceImage[] = [first.ref, ...tileRefs]
  const drawnTiles = products.filter((_, i) => swatches[i]!.drawn).map((p) => p.id)
  const laidTiles = products.filter((_, i) => swatches[i]!.laid).map((p) => p.id)
  const motifTiles: Record<string, { nx: number; ny: number }> = {}
  products.forEach((p, i) => { const m = swatches[i]!.motif; if (m) motifTiles[p.id] = m })
  const pieces: Record<string, { w: number; h: number }> = {}
  products.forEach((p, i) => { const m = swatches[i]!.piece; if (m) pieces[p.id] = m })
  const laidAs: Record<string, { w: number; h: number }> = {}
  products.forEach((p, i) => { const m = swatches[i]!.as; if (m) laidAs[p.id] = m })

  const prompt = buildPrompt({
    description: input.description ?? '',
    placed,
    hasRoom: Boolean(input.roomImageKey),
    stage: !input.roomImageKey,
    drawnTiles,
    laidTiles,
    motifTiles,
    pieces,
    laidAs,
    room: room ?? undefined,
  })

  const t1 = Date.now()
  /*
    THE FULL-SIZE TILE LAYER, DRAWN WHILE THE MODEL DRAWS. The 4K repaint needs
    the room's layout at the kept size; it depends only on the tiles and the
    room, never on the picture, so it is drawn during the model's 35–40 s
    network wait instead of after it (13.6 s on the critical path in the Nov
    2026 2K test once Real-ESRGAN no longer hid it). A 3:2 picture at 1K or
    native 2K is kept at the same size (3840 × 2576); one that comes back
    another size has its layer drawn later, as before. Started a moment after
    the request so the request is already on its way.
  */
  const predrawMs = { ms: 0, failed: false }
  const predrawn = room && compositeOn() && !imageAiStatus().sample
    ? new Promise<void>((r) => setTimeout(r, 200)).then(async () => {
      /* A request refused at once (the cost cap, a bad key) needs no layer. */
      if (predrawMs.failed) return undefined
      const s = Date.now()
      const [fw, fh] = enlargedSize(1264, 848, keptLongSide())
      try { return await fullSizeLayers(placed, room, fw, fh) } finally { predrawMs.ms = Date.now() - s }
    }).catch(() => undefined)
    : undefined
  let generated
  try {
    /* The standing rules travel as the system instruction (ai/tileRules.ts); the brief is only this picture. */
    /* The surface-mask call(s) for compositing count against the per-image cap too (up to two, ~$0.01 each). */
    generated = await generateImage({ prompt, system: tileRulebook(compositeOn() && Boolean(room)), images, aspect, extraCostUsd: room && compositeOn() ? 0.02 : 0 })
  } catch (err) {
    predrawMs.failed = true
    if (err instanceof ImageAiError) throw new ApiError(err.status, err.message)
    throw err
  }
  const t2 = Date.now()

  /*
    FINISHED (finishPicture, above), then CHECKED BEFORE IT IS KEPT: what comes
    back must still be a real picture of a usable size; a truncated or empty
    reply is the provider's failure, said as one, never stored as a mockup.
  */
  const sample = generated.provider === 'mock'
  const fin = await finishPicture(generated.data, placed, room, { sample, hiLayers: predrawn })
  if (predrawn) fin.stages['fullsize-layout.during-model'] = predrawMs.ms
  let picture = fin.picture
  const { enhanced, comp, composite, plan, lock, repainted, stages, meta } = fin
  const t3 = Date.now()

  let processed
  try {
    processed = await processImage(picture, 'room', 'ai-mockup', { minLongSide: 512 })
  } catch (err) {
    console.warn(`  image ai : unusable picture from ${generated.provider}/${generated.model} — ${(err as Error).message}`)
    throw new ApiError(502, 'The AI sent back a picture that could not be used. Try again.')
  }
  const tRecord = Date.now()
  const asset = await assetsRepo.recordAsset(processed, 'room', 'ai-mockup')
  const tEnd = Date.now()
  /* Saving, in its parts: encoding the variants, uploading them, and the database row. */
  if (processed.ms) { stages['save.encode'] = processed.ms.encode; stages['save.upload'] = processed.ms.upload }
  stages['save.record'] = tEnd - tRecord
  if (!sample) {
    console.log(`  mockup   : references ${t1 - t0}ms · model ${t2 - t1}ms · finishing ${t3 - t2}ms (${enhanced.method ?? 'as drawn'}` +
      `${composite ? `, exact tiles on ${Math.round(composite.coverage * 100)}% of the tiled area (fit ${JSON.stringify(composite.fit)}${composite.note ? `, ${composite.note}` : ''})` : ''}` +
      `${repainted ? `, tiles repainted at full size (${(repainted / 1e6).toFixed(1)} MP)` : ''}` +
      `${lock ? `, tile detail on ${Math.round(lock.coverage * 100)}% of the tiled area, shift ${lock.shift}px` : ''}) · stored ${Date.now() - t3}ms` +
      ` · stages ${Object.entries(stages).map(([k, v]) => `${k} ${v}ms`).join(', ')}` +
      ` · est. $${generated.estimatedUsd?.toFixed(3) ?? '?'}${generated.size ? ` at ${generated.size}` : ''}` +
      ` · sent ${Math.round(images.reduce((a, i) => a + i.data.length, 0) / 1024)} KB` +
      `${generated.usage ? ` · tokens in ${generated.usage.inputTokens ?? '?'} / out ${generated.usage.outputTokens ?? '?'}${generated.usage.thinkingTokens ? ` / thinking ${generated.usage.thinkingTokens}` : ''}` : ''}`)
  }

  const floor = placements.find((pl) => pl.surface === 'Floor')
  const floorSize = floor ? floor.size ?? products[placements.indexOf(floor)]!.size : null
  const count = room && floorSize ? floorCount(room, floorSize) : null
  const scale: MockupScale | null = room ? {
    room: { widthM: room.widthM, depthM: room.depthM, heightM: room.heightM, label: room.label, stated: room.stated },
    floor: count && floorSize ? { size: floorSize, across: count.across, deep: count.deep, total: count.total } : null,
  } : null
  /*
    The real texture's status, never silently skipped: which step put it in,
    how much of the tiled area it covers, and — when it is not the composite —
    exactly why not, from each step's own diagnosis.
  */
  const texture: TextureStatus = sample || !room
    ? { method: 'none', coverage: 0, reason: sample ? 'sample picture' : 'client room photo: its room is not the layout, so tiles cannot be placed by geometry' }
    : composite && composite.coverage > 0 ? { method: 'composite', coverage: composite.coverage }
    : lock && lock.coverage > 0 ? { method: 'lock', coverage: lock.coverage, reason: `composite: ${composite?.note ?? (compositeOn() ? 'surface masks unavailable' : 'TILE_COMPOSITE is off')}` }
    : { method: 'none', coverage: 0, reason: `composite: ${composite?.note ?? (compositeOn() ? 'surface masks unavailable or picture not 3:2' : 'TILE_COMPOSITE is off')}; detail lock: the picture's fine marks did not match the tile's (the model redrew them)` }
  if (!sample) console.log(`  texture  : ${texture.method} on ${Math.round(texture.coverage * 100)}% of the tiled area${texture.reason ? ` — ${texture.reason}` : ''}`)
  /*
    EACH TILE'S STATUS, by its ID: where it went, what its reference was made
    from, and whether its real texture is in the picture. A tile with no
    photograph (a drawn face) or on a surface the layout cannot draw (accents)
    is FLAGGED for review rather than reported as matched.
  */
  const drawable = new Set(['Floor', 'Walls', 'Feature wall', 'Left wall', 'Right wall', 'Skirting', 'Floor and walls', 'Shower walls', 'Backsplash'])
  const tiles = products.map((p, i) => {
    const sw = swatches[i]!
    const surface = placements[i]!.surface
    const reference = sw.drawn ? 'drawn' : p.textureKey ? 'texture' : 'photo'
    const flagged = sw.drawn ? 'no photograph — its face is drawn from colour and finish'
      : !drawable.has(surface) ? `${surface.toLowerCase()} is placed by the AI, not by the layout: check by eye`
      : undefined
    return {
      refId: refIds[i]!, productId: p.id, code: p.code, name: p.name, surface,
      size: placements[i]!.size ?? p.size, reference,
      realTexture: texture.method !== 'none' && drawable.has(surface) && !sw.drawn,
      ...(flagged ? { flagged } : {}),
    }
  })
  /* The processing history — raw picture, masks, tile mask, composite and every timing — kept beside the mockup. */
  if (!sample) {
    const usage = generated.usage
    const callCost = usage && generated.size ? costFromUsage(generated.model, generated.size, usage) : null
    const maskUsd = comp?.maskTokens ? Math.round(((comp.maskTokens.input * (Number(process.env.VISION_MASK_PRICE_IN) || 0.5) + comp.maskTokens.output * (Number(process.env.VISION_MASK_PRICE_OUT) || 3)) / 1e6) * 10000) / 10000 : 0
    keepHistory({
      key: asset.storageKey,
      raw: generated.data,
      input: !input.roomImageKey ? first.ref.data : undefined,
      composite: comp?.coverage ? comp.data : undefined,
      masks: comp?.masks,
      alpha: plan ? { width: plan.width, height: plan.height, data: plan.alpha } : undefined,
      report: {
        description: input.description ?? '',
        placements: placements.map((p, i) => ({ ref: refIds[i], surface: p.surface, size: p.size ?? products[i]!.size })),
        model: generated.model, size: generated.size ?? null,
        /* The size asked for, the size used (the cap can step down — sizeNote says why) and the pixels that came back. */
        requestedSize: generated.requestedSize ?? null, sizeNote: generated.sizeNote ?? null,
        outputPx: generated.outputPx ?? (meta.width && meta.height ? { width: meta.width, height: meta.height } : null),
        finalPx: { width: processed.width, height: processed.height },
        ms: { total: tEnd - t0, references: t1 - t0, model: t2 - t1, finishing: t3 - t2, stored: tEnd - t3, ...stages },
        cost: {
          estimatedUsd: generated.estimatedUsd ?? null,
          /* The image call, from the tokens Gemini REPORTED, at the model's published list prices (ai/imageConfig.ts). Not an invoice. */
          imageCallUsd: callCost?.totalUsd ?? null,
          imageCall: callCost,
          maskCalls: comp?.maskCalls ?? 0,
          /* The mask calls, from their reported tokens at assumed Flash rates ($0.50 in / $3 out per million; VISION_MASK_PRICE_IN / _OUT to set): the mask model has no published price. */
          maskUsd,
          maskModel: comp?.maskModel ?? null,
          maskTokens: comp?.maskTokens ?? null,
          /* Real-ESRGAN, the composite and the repaint run on this machine: no API charge. */
          upscalingUsd: 0,
          totalUsd: callCost ? Math.round((callCost.totalUsd + maskUsd) * 1e5) / 1e5 : null,
        },
        masksFound: comp?.masks?.found?.map((l) => ({ label: l, class: labelKindName(l) })) ?? null,
        usage: usage ?? null,
        texture, composite: composite ?? null, skipped: comp?.skipped ?? null, validation: comp?.validation ?? null,
        repaintedPx: repainted, enhancedBy: enhanced.method, analysisPx: comp?.analysisPx ?? null,
      },
    })
  }
  return { asset, generated, enhanced, placements, scale, lock, composite, texture, tiles }
}
