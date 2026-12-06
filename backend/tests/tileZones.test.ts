import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { buildPrompt, resolvePlacements } from '../src/ai/mockups.js'
import { heightFromBrief, roomFromBrief } from '../src/ai/roomSpec.js'
import { tileRulebook } from '../src/ai/tileRules.js'
import { loadFace, renderStage, renderLayers, STAGE_ROOM, SKIRTING_M, zoneLayout, type LaidTile } from '../src/ai/tileStage.js'

/*
  THE BATHROOM OF 24 NOV 2026: "n2 … for shower wall only … within the shower
  cubicle, chessboard marble as base tile for wall and use s1 as countertop
  back splash, Tile 2 as flooring" — chessboard went to the floor, N2 to every
  wall, s1 to the whole feature wall, and "height of 8 ft" was ignored.
*/
const brief = `Hey
Create a bathroom of 10x18 with height of 8 ft  by using  n2 to be used for shower  wall only for shower area, within the shower cubicle ,chessboard marble as base tile for wall and use s1 as countertop back splash,
Tile 2 as flooring
Use rose gold cp fiting and black sanitarywares, and above the washbasin use a mirror with warm white lighting`
const names = [
  { name: 'N2', code: 'DK-2', category: 'Wall' }, { name: 'Tile-2', code: 'SA-002', category: 'Floor' },
  { name: 's1', code: '009', category: 'Floor & wall' }, { name: 'Chessboard Marble', code: 'MS-002', category: 'Floor' },
]

describe('tile zones the customer names', () => {
  it('lays each tile in its zone: shower walls, floor, backsplash, skirting — nothing left to the admin default', () => {
    const r = resolvePlacements(['n2', 't2', 's1', 'chess'], {}, {}, brief, names)
    expect(r.placements.map((p) => p.surface)).toEqual(['Shower walls', 'Floor', 'Backsplash', 'Skirting'])
    expect(r.defaulted).toEqual([])
  })
  it('never takes a generic word for a tile name: "Tile-2" is "tile 2", not the "tile" of "base tile"', () => {
    const r = resolvePlacements(['t2', 'chess'], {}, {}, 'chessboard marble as base tile for wall, tile 2 as flooring', [names[1]!, names[3]!])
    expect(r.placements.map((p) => p.surface)).toEqual(['Floor', 'Skirting'])
  })
  it('reads the other ways a skirting, shower area and splashback are said', () => {
    const one = (text: string) => resolvePlacements(['x'], {}, {}, text, [{ name: 'Onyx', code: 'X', category: 'Floor & wall' }]).placements[0]!.surface
    expect(one('onyx as skirting')).toBe('Skirting')
    expect(one('onyx for the baseboard')).toBe('Skirting')
    expect(one('onyx in the shower area')).toBe('Shower walls')
    expect(one('onyx as kitchen backsplash')).toBe('Backsplash')
  })
  it('reads the ceiling height said in words', () => {
    expect(roomFromBrief(brief)).toMatchObject({ widthM: 3, depthM: 5.4, heightM: 2.4 })
    expect(heightFromBrief('a bedroom, 9 ft high')).toBeCloseTo(2.7, 3)
    expect(heightFromBrief('ceiling height 2.7 m')).toBeCloseTo(2.7, 3)
    expect(heightFromBrief('a 16 x 16 room')).toBeNull()
  })
  it('tells the model how each zone is laid', () => {
    expect(tileRulebook(false)).toContain('D7. TILE ZONES')
    expect(tileRulebook(false)).toMatch(/SKIRTING \(base tile, baseboard\) is one row of pieces about 100 mm high/)
  })
})

describe('the skirting in the layout', () => {
  it('draws a band SKIRTING_M high at the foot of the walls, and leaves it out of the real-tile layer', async () => {
    const W = 360, H = 240
    const px = Buffer.alloc(64 * 64 * 3, 0)
    for (let i = 0; i < 64 * 64; i++) px.set([200, 30, 30], i * 3)
    const red: LaidTile = { face: await loadFace(await sharp(px, { raw: { width: 64, height: 64, channels: 3 } }).png().toBuffer(), 300, 300, 64), widthMm: 300, heightMm: 300 }
    const plain: LaidTile = { face: await loadFace(await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 200, g: 200, b: 200 } } }).png().toBuffer(), 300, 300, 64), widthMm: 300, heightMm: 300 }
    const img = await sharp(await renderStage({ floor: plain, skirting: red }, W, H, STAGE_ROOM)).removeAlpha().raw().toBuffer()
    let redPx = 0
    for (let i = 0; i < W * H; i++) if (img[i * 3]! > 150 && img[i * 3 + 1]! < 80) redPx++
    expect(redPx).toBeGreaterThan(50)
    expect(redPx).toBeLessThan(W * H * 0.08)
    expect(SKIRTING_M).toBeCloseTo(0.1, 3)
    const layers = renderLayers({ floor: plain, walls: plain, skirting: red }, { kind: 'flat', room: STAGE_ROOM }, W, H)
    /* Where the stage drew skirting, no wall tile is marked to be painted. */
    let painted = 0
    for (let i = 0; i < W * H; i++) if (img[i * 3]! > 150 && img[i * 3 + 1]! < 80 && layers.surface[i] === 2) painted++
    expect(painted).toBeLessThan(redPx * 0.1)
  })
})

/*
  THE ZONES, DRAWN (24 Nov 2026, both generations of the bathroom): with the
  shower walls and splashback left as bare paint in the layout, the model laid
  s1 along the whole right wall from the floor to the mirror. Now the layout
  draws them, and the brief says where.
*/
describe('the shower and splashback in the layout', () => {
  const solid = async (r: number, g: number, b: number): Promise<LaidTile> => ({
    face: await loadFace(await sharp({ create: { width: 64, height: 64, channels: 3, background: { r, g, b } } }).png().toBuffer(), 300, 600, 64), widthMm: 300, heightMm: 600,
  })
  it('draws the shower in the back-left corner and the splashback as a band on the right wall — nowhere else', async () => {
    const W = 360, H = 240
    const room = { widthM: 3, depthM: 5.4, heightM: 2.4 }
    const plain = await solid(200, 200, 200), blue = await solid(30, 30, 210), green = await solid(30, 200, 30)
    const img = await sharp(await renderStage({ floor: plain, shower: blue, splash: green }, W, H, room)).removeAlpha().raw().toBuffer()
    const at = (pred: (r: number, g: number, b: number) => boolean) => {
      const xs: number[] = [], ys: number[] = []
      for (let i = 0; i < W * H; i++) if (pred(img[i * 3]!, img[i * 3 + 1]!, img[i * 3 + 2]!)) { xs.push(i % W); ys.push(Math.floor(i / W)) }
      return { n: xs.length, minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
    }
    const shower = at((r, g, b) => b > 120 && r < 90 && g < 90)
    const splash = at((r, g, b) => g > 120 && r < 90 && b < 90)
    expect(shower.n).toBeGreaterThan(200)
    expect(splash.n).toBeGreaterThan(50)
    /* The shower stays in the left half; the splashback in the right part of the frame, a band well above the floor. */
    expect(shower.maxX).toBeLessThan(W * 0.5)
    expect(splash.minX).toBeGreaterThan(W * 0.6)
    expect(splash.maxY).toBeLessThan(H * 0.65)
    /* The counter is drawn right under it: a plain grey block below the band's middle (24 Nov 2026 live run: a band drawn alone was moved and stretched). */
    const mid = Math.round((splash.minX + splash.maxX) / 2)
    let block = 0
    for (let y = splash.maxY + 1; y < Math.min(H, splash.maxY + 8); y++) {
      const i = (y * W + mid) * 3
      if (img[i]! > 80 && img[i]! < 225 && Math.abs(img[i]! - img[i + 2]!) < 25 && Math.abs(img[i]! - img[i + 1]!) < 25) block++
    }
    expect(block).toBeGreaterThan(4)
    /* Neither is handed to the real-tile layer: the AI draws them. */
    const layers = renderLayers({ floor: plain, walls: plain, shower: blue, splash: green }, { kind: 'flat', room }, W, H)
    let painted = 0
    for (let i = 0; i < W * H; i++) if (img[i * 3 + 2]! > 120 && img[i * 3]! < 90 && layers.surface[i] === 2) painted++
    expect(painted).toBeLessThan(shower.n * 0.1)
  })
  it('tells the model where each drawn zone is, and to fit the fixtures to it', () => {
    const room = roomFromBrief(brief)!
    const p = (name: string, size: string) => ({ id: name, name, code: name, size, type: 'Ceramic', finish: 'Matt', colour: 'Grey', category: 'Wall' }) as never
    const placed = [{ surface: 'Shower walls', product: p('N2', '300x600'), size: '300x600' }, { surface: 'Backsplash', product: p('s1', '600x600'), size: '600x600' }]
    const prompt = buildPrompt({ description: brief, placed, hasRoom: false, stage: true, room })
    const z = zoneLayout(room)
    expect(prompt).toContain(`the back-left corner, ${z.shower.along} m along the back wall and ${z.shower.deep} m along the left wall`)
    expect(prompt).toContain('the plain block drawn under it IS the counter')
    expect(prompt).toMatch(/never runs past the counter's ends, along the rest of the wall or down to the floor/)
    expect(prompt).toMatch(/A mirror or cabinet goes ABOVE the band/)
    expect(prompt).toContain(`Backsplash (T2 "s1", 600 × 600 mm): only the band reference image 1 draws above the countertop — ${Math.round((z.splash.length / 0.6) * 10) / 10} tiles along the counter × 1 course high; nowhere else`)
    /* The counter in the layout is the counter the brief names. */
    expect(z.vanity.length).toBeCloseTo(z.splash.length, 6)
    expect(z.vanity.near + z.vanity.length + z.splash.from).toBeCloseTo(room.depthM, 6)
    expect(tileRulebook(false)).toMatch(/Where reference image 1 draws a zone, the zone is exactly there/)
  })
})
