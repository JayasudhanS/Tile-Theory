import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { feetLabel, isSheet, patternKind, patternRule, sizeLabel, TILE_RULEBOOK } from '../src/ai/tileRules.js'
import { refineFace, toReferenceJpeg } from '../src/ai/refineReference.js'

const product = (over: Partial<{ name: string; type: string; description: string; faceShows: 'single' | 'laid' }> = {}) =>
  ({ name: 'Tile', type: 'Ceramic', description: '', faceShows: 'single' as const, ...over })

describe('sizes, in feet first', () => {
  it('says a tile the way a showroom quotes it', () => {
    expect(feetLabel('300x300')).toBe('1 × 1 ft')
    expect(feetLabel('600x1200')).toBe('2 × 4 ft')
    expect(feetLabel('75x300')).toBe('0.25 × 1 ft')
    /* Not a flattering round number when it is not one. */
    expect(feetLabel('800x800')).toBe('2.62 × 2.62 ft')
    expect(sizeLabel('300x600')).toBe('1 × 2 ft (300 × 600 mm)')
  })
})

describe('what kind of tile it is', () => {
  it('knows a mosaic is sold as a sheet, and a laid ceramic photo is not one', () => {
    expect(isSheet(product({ name: 'Black Penny Round', type: 'Mosaic', faceShows: 'laid' }))).toBe(true)
    expect(isSheet(product({ name: 'Frost Mosaic', type: 'Mosaic', faceShows: 'laid' }))).toBe(true)
    expect(isSheet(product({ name: 'White Square Gloss', type: 'Ceramic', faceShows: 'laid' }))).toBe(false)
    /* The admin said the photo is ONE tile: never a sheet. */
    expect(isSheet(product({ name: 'Diamond Mosaic Look', type: 'Mosaic', faceShows: 'single' }))).toBe(false)
  })

  it('names the pattern each failure came from', () => {
    expect(patternKind(product({ name: 'Black Penny Round', type: 'Mosaic' }), { laid: true, piece: { w: 21, h: 19 } }, [300, 300])).toBe('penny')
    expect(patternKind(product({ name: 'Frost Mosaic', type: 'Mosaic' }), { laid: true, piece: { w: 25, h: 25 } }, [300, 300])).toBe('mosaic')
    expect(patternKind(product({ name: 'Emerald Metro' }), { laid: true }, [300, 75])).toBe('brick')
    expect(patternKind(product({ name: 'Sand Diagonal' }), { laid: false, motif: { nx: 3, ny: 3 } }, [300, 300])).toBe('printed')
    expect(patternKind(product({ name: 'Cartago Grey', type: 'Stone' }), { laid: true }, [300, 900])).toBe('plank')
    expect(patternKind(product({ name: 'Beige Marble', type: 'Marble' }), { laid: false }, [600, 600])).toBe('veined')
    expect(patternKind(product({ name: 'White Gloss' }), { laid: false }, [300, 300])).toBe('plain')
  })

  it('tells the model pennies are small circles, never hexagons', () => {
    const rule = patternRule('penny', [300, 300], { laid: true, piece: { w: 21, h: 19 } })
    expect(rule).toContain('ROUND discs about 19 mm')
    expect(rule).toContain('never hexagons')
    expect(rule).toContain('16 to a foot')
  })

  it('lays a metro in running bond, long side level', () => {
    expect(patternRule('brick', [300, 75], { laid: true })).toMatch(/300 × 75 mm \(4:1\), long side HORIZONTAL, laid in running bond/)
  })

  it('keeps the rules a model is held to in one numbered rulebook', () => {
    for (const rule of ['A1.', 'B1.', 'B2.', 'B4.', 'C1.', 'D3.', 'E1.']) expect(TILE_RULEBOOK).toContain(rule)
  })
})

describe('the tile photograph, cleaned before it is used', () => {
  const raw = async (img: Buffer) => sharp(img).raw().toBuffer({ resolveWithObject: true })

  it('trims a flat white margin from a product shot', async () => {
    const tile = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 120, g: 90, b: 60 } } })
      .composite([{ input: Buffer.from('<svg width="300" height="300"><path d="M0 0L300 300M300 0L0 300" stroke="#000" stroke-width="6"/></svg>'), top: 0, left: 0 }])
      .png().toBuffer()
    const shot = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#ffffff' } })
      .composite([{ input: tile, top: 50, left: 50 }]).png().toBuffer()
    const meta = await sharp(await refineFace(shot)).metadata()
    expect(meta.width).toBeGreaterThan(280)
    expect(meta.width).toBeLessThanOrEqual(300)
    expect(meta.height).toBeLessThanOrEqual(300)
  })

  it('never crops a seamless texture whose edge is pale grout', async () => {
    const grid = await sharp({ create: { width: 256, height: 256, channels: 3, background: '#d8d4cc' } })
      .composite([{ input: Buffer.from('<svg width="256" height="256">' +
        Array.from({ length: 4 }, (_, i) => Array.from({ length: 4 }, (_, j) => `<rect x="${i * 64 + 3}" y="${j * 64 + 3}" width="58" height="58" fill="#7a5c3e"/>`).join('')).join('') +
        '</svg>'), top: 0, left: 0 }]).png().toBuffer()
    expect((await sharp(await refineFace(grid)).metadata()).width).toBe(256)
  })

  it('evens out a lighting gradient but leaves a checkerboard alone', async () => {
    /* Left half 30 % darker: a phone photo lit from one side. */
    const W = 200, H = 200
    const lit = Buffer.alloc(W * H * 3)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = Math.round(150 * (0.75 + 0.35 * (x / W))); lit.fill(v, (y * W + x) * 3, (y * W + x) * 3 + 3) }
    const out = await raw(await refineFace(await sharp(lit, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()))
    const at = (x: number) => out.data[(100 * W + x) * 3]!
    expect(Math.abs(at(10) - at(190)) / at(190)).toBeLessThan(0.12)

    const checker = Buffer.alloc(W * H * 3)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) checker.fill(((x / 50) ^ (y / 50)) & 1 ? 230 : 30, (y * W + x) * 3, (y * W + x) * 3 + 3)
    const kept = await raw(await refineFace(await sharp(checker, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()))
    expect(kept.data[(25 * W + 25) * 3]).toBe(30)
    expect(kept.data[(25 * W + 75) * 3]).toBe(230)
  })

  it('sends references as a full-colour JPEG, no larger than asked', async () => {
    const big = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#336699' } }).png().toBuffer()
    const jpg = await toReferenceJpeg(big, 1536)
    const meta = await sharp(jpg).metadata()
    expect(meta.format).toBe('jpeg')
    expect(meta.width).toBe(1536)
    expect(meta.chromaSubsampling).toBe('4:4:4')
  })
})
