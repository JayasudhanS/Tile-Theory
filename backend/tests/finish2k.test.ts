import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import sharp from 'sharp'
import type { ApiProduct } from '../src/repo/catalogue.js'
import { compositePicture } from '../src/ai/mockupPicture.js'
import { stageReference } from '../src/ai/mockups.js'
import { renderLayers, STAGE_ROOM } from '../src/ai/tileStage.js'
import { surfacesFor } from '../src/ai/mockups.js'
import { aiUpscaleMinScale, enhanceImage } from '../src/ai/enhance.js'
import type { SurfaceMasks } from '../src/ai/surfaceMasks.js'

/*
  NATIVE 2K, FINISHED AT 1K SPEED (Nov 2026). A 2528 × 1696 picture is decided
  on at Nano Banana's 1K size — masks asked for at that size, the plan made at
  it — and enlarged to 4K the quick way; a 1K picture is finished exactly as
  before. The work that does not need the masks runs while they are awaited.
*/
const tile = (over: Partial<ApiProduct>): ApiProduct => ({
  id: 'p', name: 'Tile', code: 'C', collectionId: 'c', brand: 'Varmora', category: '', pattern: '',
  type: 'Ceramic', finish: 'Matt', colour: 'Beige', size: '600x600', thickness: '9mm', description: '',
  sizes: [], finishes: [], images: [], status: 'published', availability: '', availabilityNote: '', faceShows: 'single',
  ...over,
})
const placed = [
  { surface: 'Floor', product: tile({ id: 'f', name: 'Floor Stone', colour: 'Beige' }), size: '600x600' },
  { surface: 'Walls', product: tile({ id: 'w', name: 'Wall Green', colour: 'Green' }), size: '300x600' },
]
/* The vision model's answer, as a perfect one would be: the layout's own planes, at whatever size it is asked about. */
function maskOf(seen: { w: number; h: number }[], hold?: () => Promise<void>) {
  return async (pic: Buffer): Promise<SurfaceMasks | null> => {
    const m = await sharp(pic).metadata()
    seen.push({ w: m.width!, h: m.height! })
    if (hold) await hold()
    const layers = renderLayers(await surfacesFor(placed, 512), { kind: 'flat', room: STAGE_ROOM }, m.width!, m.height!)
    const label = new Uint8Array(m.width! * m.height!)
    for (let i = 0; i < label.length; i++) { const p = layers.plane[i]!; label[i] = p === 1 ? 1 : p >= 3 ? 7 + p : 0 }
    return { width: m.width!, height: m.height!, label, classes: new Uint8Array(label.length), found: ['floor', 'back wall', 'left wall', 'right wall'] }
  }
}
/* The "AI picture": the layout as the model was shown it, at the size it would come back. */
const pictureAt = async (w: number, h: number) => sharp((await stageReference(placed, STAGE_ROOM)).data).resize(w, h, { fit: 'fill' }).png().toBuffer()

describe('a native 2K picture is decided on at 1K', () => {
  /* These are about the composite, whatever backend/.env says (it may have TILE_COMPOSITE=off). */
  const savedComposite = process.env.TILE_COMPOSITE
  beforeEach(() => { process.env.TILE_COMPOSITE = 'on' })
  afterEach(() => { if (savedComposite === undefined) delete process.env.TILE_COMPOSITE; else process.env.TILE_COMPOSITE = savedComposite })

  it('asks for masks, and makes the plan, at 1264 × 848 — and draws other work while the masks are awaited', async () => {
    const seen: { w: number; h: number }[] = []
    const order: string[] = []
    let release!: () => void
    const held = new Promise<void>((r) => { release = r })
    const out = await compositePicture(await pictureAt(2528, 1696), placed, STAGE_ROOM, {
      masksFor: maskOf(seen, async () => { order.push('masks asked'); await held; order.push('masks back') }),
      whileMasks: async () => { order.push('other work'); release() },
    })
    expect(seen).toEqual([{ w: 1264, h: 848 }])
    expect(out?.analysisPx).toEqual({ width: 1264, height: 848 })
    expect(out?.plan?.width).toBe(1264)
    expect(out?.coverage).toBeGreaterThan(0.5)
    /* The other work ran while the mask answer was still outstanding. */
    expect(order).toEqual(['masks asked', 'other work', 'masks back'])
  }, 120_000)

  it('leaves a 1K picture at its own size', async () => {
    const seen: { w: number; h: number }[] = []
    const out = await compositePicture(await pictureAt(1264, 848), placed, STAGE_ROOM, { masksFor: maskOf(seen) })
    expect(seen).toEqual([{ w: 1264, h: 848 }])
    expect(out?.analysisPx).toEqual({ width: 1264, height: 848 })
  }, 120_000)
})

describe('a small step to 4K needs no AI upscaler', () => {
  const saved = process.env.ENHANCE_AI_MIN_SCALE
  afterEach(() => { if (saved === undefined) delete process.env.ENHANCE_AI_MIN_SCALE; else process.env.ENHANCE_AI_MIN_SCALE = saved })

  it('takes Lanczos below 1.6× — a native 2K picture is 1.52× from 4K, a 1K one 3.04×', () => {
    delete process.env.ENHANCE_AI_MIN_SCALE
    expect(aiUpscaleMinScale()).toBe(1.6)
    expect(3840 / 2528).toBeLessThan(aiUpscaleMinScale())
    expect(3840 / 1264).toBeGreaterThan(aiUpscaleMinScale())
    process.env.ENHANCE_AI_MIN_SCALE = '1.2'
    expect(aiUpscaleMinScale()).toBe(1.2)
  })

  it('enlarges the quick, crisp way to the kept size, at once', async () => {
    const pic = await sharp({ create: { width: 632, height: 424, channels: 3, background: '#406050' } }).png().toBuffer()
    const t = Date.now()
    const out = await enhanceImage(pic, { maxLongSide: 960, maxScale: 4, fast: true, crisp: true })
    expect(Date.now() - t).toBeLessThan(5000)
    expect(out).toMatchObject({ enhanced: true, method: 'fast', width: 960, height: 644 })
  })
})
