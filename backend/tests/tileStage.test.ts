import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { findRepeat, laidSwatch, loadFace, renderStage } from '../src/ai/tileStage.js'
import { buildPrompt } from '../src/ai/mockups.js'
import { TILE_RULEBOOK } from '../src/ai/tileRules.js'
import type { ApiProduct } from '../src/repo/catalogue.js'

/*
  THE TILES, LAID BEFORE THE AI SEES THEM.

  The reviews said a 600 mm tile and a 400 mm tile came back the same size.
  These check the scale is in the pictures the model is given — as joints,
  at the right spacing — rather than only in words.
*/

const solid = (r: number, g: number, b: number) =>
  sharp({ create: { width: 64, height: 64, channels: 3, background: { r, g, b } } }).png().toBuffer()

/* Pixel brightness along the middle row of a swatch. */
async function row(png: Buffer) {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
  const y = Math.floor(info.height / 2) + 7
  return Array.from({ length: info.width }, (_, x) => data[(y * info.width + x) * info.channels]!)
}

/* Where the joints fall: columns that are darker than the tile around them. */
function joints(line: number[]) {
  const face = Math.max(...line)
  const at: number[] = []
  line.forEach((v, x) => { if (v < face - 20 && (at.length === 0 || x - at[at.length - 1]! > 4)) at.push(x) })
  return at
}

describe('the laid swatch', () => {
  it('shows a 600 mm tile and a 400 mm tile at their true, different sizes', async () => {
    const face = await loadFace(await solid(220, 220, 220), 600, 600)
    const six = joints(await row(await laidSwatch({ face, widthMm: 600, heightMm: 600 }, 1536)))
    const four = joints(await row(await laidSwatch({ face: await loadFace(await solid(220, 220, 220), 400, 400), widthMm: 400, heightMm: 400 }, 1536)))

    /* A 2.4 m patch: 4 tiles of 600 mm across, 6 of 400 mm. */
    const gap = (j: number[]) => (j[j.length - 1]! - j[0]!) / (j.length - 1)
    expect(gap(six)).toBeCloseTo(1536 / 4, -1)
    expect(gap(four)).toBeCloseTo(1536 / 6, -1)
  })

  it('carries the tile face itself, not a description of it', async () => {
    const face = await loadFace(await solid(200, 40, 40), 600, 600)
    const { data } = await sharp(await laidSwatch({ face, widthMm: 600, heightMm: 600 }, 256)).raw()
      .toBuffer({ resolveWithObject: true })
    /* Mid-tile is the face's own red. */
    const i = (32 * 256 + 32) * 3
    expect([data[i], data[i + 1], data[i + 2]]).toEqual([200, 40, 40])
  })
})

describe('the tile layout', () => {
  it('draws the room at the size the model is asked for', async () => {
    const floor = { face: await loadFace(await solid(230, 225, 215), 600, 600), widthMm: 600, heightMm: 600 }
    const meta = await sharp(await renderStage({ floor }, 384, 256)).metadata()
    expect([meta.width, meta.height]).toEqual([384, 256])
  })
})

describe('the brief, with a tile layout', () => {
  const tile = (over: Partial<ApiProduct>): ApiProduct => ({
    id: 'p', name: 'Tile', code: 'C', collectionId: 'c', brand: 'Varmora', category: '', pattern: '',
    type: 'Stone', finish: 'Matt', colour: 'Beige', size: '600x600', thickness: '9mm', description: '',
    sizes: [], finishes: [], images: [], status: 'published', availability: '', availabilityNote: '',
    ...over,
  })

  it('tells the model the layout is the scale, and numbers the tiles after it', () => {
    const prompt = buildPrompt({
      description: 'A bathroom', hasRoom: false, stage: true,
      placed: [
        { surface: 'Floor', product: tile({ name: 'Terrazzo Ivory' }), size: '600x600' },
        { surface: 'Walls', product: tile({ name: 'Speckle Grey' }), size: '400x400' },
      ],
    })
    expect(prompt).toContain('REFERENCE IMAGE 1 IS THE TILE LAYOUT OF THIS ROOM')
    expect(prompt).toContain('"Terrazzo Ivory" — reference image 2: left, a 1.6 m × 2.4 m patch laid at true scale; right, its real surface up close')
    expect(prompt).toContain('"Speckle Grey" — reference image 3')
    /* The standing grid rule lives in the rulebook (system instruction); the brief says to keep every joint. */
    expect(prompt).toContain('every tile, joint, colour and spot exactly where it is')
    expect(TILE_RULEBOOK).toContain('keep the number of tiles, every joint line')
    expect(prompt).toContain('every spot, chip and vein at the size and spacing shown')
  })
})

/*
  A tile photographed ALREADY LAID (hexagons, a motif grid, squares in a
  pattern) is a surface, not one tile — laying it again in its own grid made
  a grid of little pictures of grids the model could not read.
*/
describe('telling a photo of laid tiles from a photo of one tile', () => {
  /* A 960 × 720 wall of 120 px tiles: alternating shades, dark 4 px joints. */
  async function laidWall() {
    const W = 960, H = 720, P = 120
    const px = Buffer.alloc(W * H * 3)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const joint = x % P < 4 || y % P < 4
      const shade = ((Math.floor(x / P) + Math.floor(y / P)) % 2) ? 200 : 170
      const v = joint ? 60 : shade
      const i = (y * W + x) * 3
      px[i] = v; px[i + 1] = v; px[i + 2] = v
    }
    return sharp(px, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
  }

  it('finds the repeat of a laid surface, both ways', async () => {
    const r = await findRepeat(await laidWall())
    expect(r).not.toBeNull()
    /* The pattern repeats every two tiles (alternating shades) or every tile. */
    expect([120, 240]).toContainEqual(Math.round(r!.px / 10) * 10)
    expect(Math.round(r!.px)).toBe(Math.round(r!.py))
    expect(r!.nx).toBeGreaterThanOrEqual(2)
    expect(r!.ny).toBeGreaterThanOrEqual(2)
  })

  it('leaves a single tile with random veining alone', async () => {
    const W = 800, H = 800
    const px = Buffer.alloc(W * H * 3)
    let seed = 7
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    for (let i = 0; i < W * H; i++) { const v = 180 + Math.round(rnd() * 40); px[i * 3] = v; px[i * 3 + 1] = v - 5; px[i * 3 + 2] = v - 12 }
    const img = await sharp(px, { raw: { width: W, height: H, channels: 3 } }).blur(3).png().toBuffer()
    expect(await findRepeat(img)).toBeNull()
    expect(await findRepeat(await solid(220, 210, 200))).toBeNull()
  })

  it('tells the model a laid photo is the shape and pattern, not one square', () => {
    const p: ApiProduct = {
      id: 'hex', name: 'Black honey comb', code: 'TE-286', collectionId: 'c', brand: '', category: '', pattern: '',
      type: 'Stone', finish: 'Matt', colour: 'Black', size: '300x300', thickness: '', description: '',
      sizes: [], finishes: [], images: [], status: 'published', availability: '', availabilityNote: '',
    }
    const prompt = buildPrompt({ description: '', hasRoom: false, stage: true, placed: [{ surface: 'Floor', product: p }], laidTiles: ['hex'] })
    expect(prompt).toContain('ALREADY LAID')
    expect(prompt).toContain('never re-lay it as plain squares')
  })
})
