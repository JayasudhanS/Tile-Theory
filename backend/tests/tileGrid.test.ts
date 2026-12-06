import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { loadFace, modelJoint, faceBusyness, type LaidTile } from '../src/ai/tileStage.js'
import { buildPrompt } from '../src/ai/mockups.js'
import { floorCount, roomFromBrief } from '../src/ai/roomSpec.js'
import { TILE_RULEBOOK, tileRulebook } from '../src/ai/tileRules.js'
import type { ApiProduct } from '../src/repo/catalogue.js'

/*
  TILE COUNT AND GRID (Nov 2026 bedroom, 16 x 16 ft): a stone printed with
  small squares drawn as 6-inch tiles on a 1 ft wall; a 7 x 3 ft oak slab drawn
  as parquet; "16.3 x 16.3" tiles where the salesperson counts 16.
*/
const tile = (over: Partial<ApiProduct>): ApiProduct => ({
  id: 'p', name: 'Tile', code: 'C', collectionId: 'c', brand: 'Varmora', category: '', pattern: '',
  type: 'Stone', finish: 'Matt', colour: 'Grey', size: '300x300', thickness: '9mm', description: '',
  sizes: [], finishes: [], images: [], status: 'published', availability: '', availabilityNote: '', faceShows: 'single',
  ...over,
})

describe('the tile trade’s foot', () => {
  it('counts 16 tiles of 1 ft (300 mm) across a 16 x 16 ft room, not 16.3', () => {
    const room = roomFromBrief('make a bedroom size of 16 x 16')!
    expect(room.widthM).toBeCloseTo(4.8, 3)
    expect(floorCount(room, '300x300')).toMatchObject({ across: 16, deep: 16, total: 256 })
    expect(floorCount(room, '600x600')).toMatchObject({ across: 8, deep: 8 })
    /* A 7 x 3 ft slab: 16 / 7 across, 16 / 3 deep. */
    const slab = floorCount(room, '2100x900')!
    expect(slab.across).toBeCloseTo(16 / 7, 3)
    expect(slab.deep).toBeCloseTo(16 / 3, 3)
  })
})

describe('the grid check in the brief', () => {
  it('states every surface’s count as numbered steps, and that printed lines are not joints', () => {
    const room = roomFromBrief('make a bedroom size of 16 x 16')!
    const prompt = buildPrompt({
      description: 'make a bedroom size of 16 x 16', hasRoom: false, stage: true, room,
      placed: [
        { surface: 'Right wall', product: tile({ name: 'g-1' }), size: '300x300' },
        { surface: 'Left wall', product: tile({ name: 's1' }), size: '600x600' },
        { surface: 'Floor', product: tile({ name: 'oak', type: 'Wood' }), size: '2100x900' },
        { surface: 'Feature wall', product: tile({ name: 'Black Penny Round' }), size: '300x300' },
      ],
    })
    expect(prompt).toContain('GRID CHECK')
    expect(prompt).toContain('1. Right wall (T1 "g-1", 300 × 300 mm): 16 along it')
    expect(prompt).toContain('2. Left wall (T2 "s1", 600 × 600 mm): 8 along it')
    expect(prompt).toContain('3. Floor (T3 "oak", 2100 × 900 mm): 2.3 tiles along the back wall\'s bottom edge, and 5.3 from the back wall')
    expect(prompt).toContain('4. Back wall (T4 "Black Penny Round", 300 × 300 mm): 16 along it')
    expect(prompt).toMatch(/printed inside a tile are its face — never extra joints, never smaller tiles/)
  })
})

describe('the rulebook follows the composite setting', () => {
  it('tells the model its tiles are final when nothing re-paints them', () => {
    expect(tileRulebook(true)).toBe(TILE_RULEBOOK)
    expect(TILE_RULEBOOK).toContain('A5. The floor and wall planes of reference image 1 will be re-painted')
    const final = tileRulebook(false)
    expect(final).toContain('A5. Nothing corrects the tiles after you')
    expect(final).not.toContain('will be re-painted')
    for (const rule of ['B9. THE GRID COMES ONLY FROM REFERENCE IMAGE 1', 'B10. LARGE FORMATS', 'B11.', 'GRID CHECK']) expect(final).toContain(rule)
  })
})

describe('joints the model can count', () => {
  const face = async (draw: (x: number, y: number) => number) => {
    const S = 240, px = Buffer.alloc(S * S * 3)
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const v = draw(x, y); px.set([v, v, v - 6], (y * S + x) * 3) }
    return loadFace(await sharp(px, { raw: { width: S, height: S, channels: 3 } }).png().toBuffer(), 300, 300, 240)
  }
  it('sets a grout apart from the lines printed inside a busy face (a stone printed as small squares)', async () => {
    /* Grey stone printed with 60 px sub-squares outlined a little darker — like g-1. */
    const f = await face((x, y) => (x % 60 < 2 || y % 60 < 2 ? 105 : 128 + ((x * 7 + y * 13) % 17)))
    expect(faceBusyness(f)).toBeGreaterThan(6)
    const j = modelJoint({ face: f } as LaidTile)
    expect(j.bold).toBe(true)
    /* A light grout on this darker face: well above the face, not the shade-darker line its print already has. */
    expect(j.grout[0]).toBeGreaterThan(170)
  })
  it('gives a pale busy face a dark grout, and a plain face its quiet joint', async () => {
    const pale = await face((x, y) => (x % 40 < 2 ? 200 : 228 + ((x + y) % 9)))
    expect(modelJoint({ face: pale } as LaidTile)).toMatchObject({ bold: true })
    expect(modelJoint({ face: pale } as LaidTile).grout[0]).toBeLessThan(200)
    const plain = await face(() => 240)
    expect(modelJoint({ face: plain } as LaidTile).bold).toBe(false)
  })
})

describe('numbered tiles in the brief', () => {
  const ids = ['oak', 'g1', 'penny', 's1']
  const names = [
    { name: 'oak', code: '008', category: 'Floor' }, { name: 'g-1', code: '005', category: 'Wall' },
    { name: 'Black Penny Round', code: 'MO-002', category: 'Wall & floor' }, { name: 's1', code: '009', category: 'Wall' },
  ]
  it('reads "tile 3 and 4 as highlighter": the feature wall, then a side wall the layout lays — not the admin defaults', async () => {
    const { resolvePlacements, highlightsFromBrief } = await import('../src/ai/mockups.js')
    const brief = 'make a living room size of 16 x 16 use a tile 1 for floor, tile 2 for wall, tile 3 and 4 as highlighter'
    expect(highlightsFromBrief(brief, 4)).toEqual([false, false, true, true])
    const r = resolvePlacements(ids, {}, {}, brief, names)
    expect(r.placements.map((p) => p.surface)).toEqual(['Floor', 'Walls', 'Feature wall', 'Left wall'])
    expect(r.defaulted).toEqual([])
  })
  it('reads lists of tile numbers for a surface', async () => {
    const { surfacesFromBrief } = await import('../src/ai/mockups.js')
    expect(surfacesFromBrief('tile 1 for floor, tile 2 and 3 for the walls', 4)).toEqual(['Floor', 'Walls', 'Walls', undefined])
    expect(surfacesFromBrief('tiles 1 & 2 on the floor', 3)).toEqual(['Floor', 'Floor', undefined])
  })
})

describe('stress-test gaps (Nov 2026)', () => {
  it('reads a room size beside a misspelled room word', () => {
    const r = roomFromBrief('mak a bathrom 9x9 use chesbord marbel as flor plz')
    expect(r).toMatchObject({ stated: true, label: '9 × 9 ft' })
    expect(roomFromBrief('a bedrom 12 x 14').label).toBe('12 × 14 ft')
    /* A tile size is still a tile size. */
    expect(roomFromBrief('a bathroom with 300x300 tiles').stated).toBe(false)
  })
  it('mixes the "walls" tile into a side wall when every wall is named for another tile — never lost', async () => {
    const { resolvePlacements } = await import('../src/ai/mockups.js')
    const ids = ['terracotta', 'sand', 'n3', 'frost', 'line']
    const names = [
      { name: 'Terracotta Square', category: 'Floor' }, { name: 'Sand Diagonal Ceramic', category: 'Floor' }, { name: 'N3', category: 'Wall' },
      { name: 'Frost Mosaic', category: 'Wall' }, { name: 'Line', category: 'Floor & wall' },
    ]
    const r = resolvePlacements(ids, {}, {}, 'bedroom 12 x 14 ft. floor terracotta square, walls sand diagonal ceramic, feature wall N3, left wall frost mosaic, right wall line', names)
    const s = r.placements.map((p) => p.surface)
    expect(s).toEqual(['Floor', 'Left wall', 'Feature wall', 'Left wall', 'Right wall'])
  })
  it('lays an "everywhere" tile on the floor and the walls', async () => {
    const { surfacesFor, buildPrompt } = await import('../src/ai/mockups.js')
    const p = tile({ name: 'White Square Gloss', colour: 'White' })
    const placed = [{ surface: 'Floor and walls', product: p, size: '300x300' }]
    const s = await surfacesFor(placed, 64)
    expect(s.floor).toBeTruthy()
    expect(s.walls).toBeTruthy()
    const room = roomFromBrief('a small 8 x 8 ft powder room')
    const prompt = buildPrompt({ description: 'white gloss everywhere', placed, hasRoom: false, stage: true, room })
    expect(prompt).toContain('the floor AND every wall')
    expect(prompt).toMatch(/Walls \(T1 "White Square Gloss", 300 × 300 mm, the same tile\): back wall 8 along it/)
  })
})
