import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { floorCount, roomFromBrief, tileSizeFromBrief } from '../src/ai/roomSpec.js'
import { loadFace, renderLayers, renderPanoStage, renderStage, panoRoomOf, STAGE_ROOM, type LaidTile } from '../src/ai/tileStage.js'
import { lockTiles } from '../src/ai/tileLock.js'
import { buildPrompt } from '../src/ai/mockups.js'
import type { ApiProduct } from '../src/repo/catalogue.js'

/*
  THE ROOM'S SIZE IS READ, AND THE TILES ARE COUNTED.

  The owner's own example: a 1 x 1 ft tile in a 10 x 10 ft room is ten across
  and ten deep — whether or not the brief remembers to say so in a way a model
  would act on. These check the size is read from the words, the layout is
  drawn to it, and the finished picture's tiles are the catalogue's own.
*/

describe('reading the room from the brief', () => {
  it('reads feet, however they are written', () => {
    for (const said of ['a 10 x 10 ft bathroom', "A 10' x 10' bathroom", 'bathroom, 10ft by 10ft', 'a 10 X 10 feet bathroom', 'a 10 x 10 bathroom']) {
      const r = roomFromBrief(said)
      expect(r.stated, said).toBe(true)
      expect(r.widthM, said).toBeCloseTo(3.0, 2)
      expect(r.depthM, said).toBeCloseTo(3.0, 2)
    }
  })

  it('reads metres, a ceiling height, and an area', () => {
    expect(roomFromBrief('A 3.5 x 4 m kitchen')).toMatchObject({ widthM: 3.5, depthM: 4, stated: true })
    expect(roomFromBrief('living room 12 x 15 x 10 ft').heightM).toBeCloseTo(3.0, 2)
    expect(roomFromBrief('a 100 sq ft bathroom').widthM).toBeCloseTo(3.0, 2)
  })

  it('does not take a tile size, or ordinary words, for the room', () => {
    expect(roomFromBrief('a bathroom with 600x600 mm tiles').stated).toBe(false)
    expect(roomFromBrief('a bathroom with 2 x 2 ft tiles').stated).toBe(false)
    expect(roomFromBrief('a modern living room with 2 sofas and 4 x chairs in marble').stated).toBe(false)
    expect(roomFromBrief('a 10 x 12 marble hall').stated).toBe(true)
  })

  it('falls back to the usual size of that kind of room', () => {
    expect(roomFromBrief('A bright bathroom')).toMatchObject({ widthM: 2.8, depthM: 3.4, stated: false })
    expect(roomFromBrief('something calm')).toMatchObject({ widthM: STAGE_ROOM.widthM, depthM: STAGE_ROOM.depthM, stated: false })
    expect(roomFromBrief('', 'Kitchen').widthM).toBe(3.8)
  })

  it('reads a tile size said in words, and which surface it was said of', () => {
    expect(tileSizeFromBrief('a 10 x 10 ft room with 1 x 1 ft tiles')).toEqual({ surface: 'Floor', size: '300x300' })
    expect(tileSizeFromBrief('bathroom, wall tiles 300x600 mm')).toEqual({ surface: 'Walls', size: '300x600' })
    expect(tileSizeFromBrief('a 10 x 10 ft bathroom')).toBeNull()
  })

  it('counts a 1 ft tile in a 10 x 10 ft room as ten by ten', () => {
    const c = floorCount(roomFromBrief('a 10 x 10 ft bathroom'), '300x300')!
    expect([c.across, c.deep, c.total]).toEqual([10, 10, 100])
    expect(floorCount(roomFromBrief('a 10 x 10 ft bathroom'), '600x600')!.total).toBe(25) // 2 x 2 ft tiles: exactly 5 x 5 in the trade's foot
  })
})

const solid = (r: number, g: number, b: number) =>
  sharp({ create: { width: 64, height: 64, channels: 3, background: { r, g, b } } }).png().toBuffer()

describe('the layout, drawn in that room', () => {
  it('shows ten tiles across the back of a 10 ft room laid with 1 ft tiles', async () => {
    const room = roomFromBrief('a 10 x 10 ft room')
    const floor: LaidTile = { face: await loadFace(await solid(225, 220, 210), 304.8, 304.8), widthMm: 304.8, heightMm: 304.8 }
    const layers = renderLayers({ floor }, { kind: 'flat', room }, 1536, 1024)
    /* Along the floor just in front of the back wall: joints are darker than the tile. */
    let y = 0
    for (let j = 0; j < 1024; j++) if (layers.surface[j * 1536 + 500] === 1) { y = j + 6; break }
    let joints = 0, was = false, first = -1, last = -1
    for (let x = 0; x < 1536; x++) {
      if (layers.surface[y * 1536 + x] !== 1) continue
      if (first < 0) first = x
      last = x
      const dark = layers.albedo[(y * 1536 + x) * 3]! < 215
      if (dark && !was) joints++
      was = dark
    }
    expect(last - first).toBeGreaterThan(300)
    /* Ten tiles between the side walls: nine joints between them, and one at each wall. */
    expect(joints).toBeGreaterThanOrEqual(9)
    expect(joints).toBeLessThanOrEqual(11)
  })

  it('draws the 360° in the same room, to the 2:1 shape', async () => {
    const room = roomFromBrief('a 10 x 10 ft room')
    const floor: LaidTile = { face: await loadFace(await solid(225, 220, 210), 300, 300), widthMm: 300, heightMm: 300 }
    const box = panoRoomOf(room)
    expect(box.halfW * 2).toBeCloseTo(room.widthM)
    const meta = await sharp(await renderPanoStage({ floor }, 512, box)).metadata()
    expect([meta.width, meta.height]).toEqual([512, 256])
    expect((await sharp(await renderStage({ floor }, 384, 256, room)).metadata()).width).toBe(384)
  })

  it('tells the model the exact count', () => {
    const tile: ApiProduct = {
      id: 'p', name: 'Ivory', code: 'C', collectionId: 'c', brand: '', category: '', pattern: '',
      type: 'Stone', finish: 'Matt', colour: 'Beige', size: '300x300', thickness: '', description: '',
      sizes: [], finishes: [], images: [], status: 'published', availability: '', availabilityNote: '',
    }
    const prompt = buildPrompt({
      description: 'a 10 x 10 ft bathroom', hasRoom: false, stage: true,
      placed: [{ surface: 'Floor', product: tile }], room: roomFromBrief('a 10 x 10 ft bathroom'),
    })
    expect(prompt).toContain('the floor is 10 × 10 ft and holds exactly 10 across × 10 deep of this tile')
  })
})

/*
  THE TILE DETAIL LOCK: the tile's own surface back in the picture where the
  picture still shows the layout, and nothing touched where it does not.
*/
describe('putting the real tile back', () => {
  /* About the size a model returns (the lock runs on the 4K enhanced picture): far tiles of the level catalogue camera need it. */
  const W = 1536, H = 1024

  /* A tile with marks at every scale, so "detail" is measurable. */
  async function speckled() {
    const S = 512, px = Buffer.alloc(S * S * 3)
    let s = 11
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647)
    for (let i = 0; i < S * S; i++) { const v = 205 + (rnd() < 0.08 ? -70 : 0) + Math.round((rnd() - 0.5) * 16); px[i * 3] = v; px[i * 3 + 1] = v - 6; px[i * 3 + 2] = v - 16 }
    return sharp(px, { raw: { width: S, height: S, channels: 3 } }).blur(0.8).png().toBuffer()
  }

  /* How busy a region is: mean absolute step between neighbours. */
  const busy = (data: Buffer, x0: number, y0: number, w: number, h: number) => {
    let s = 0, n = 0
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w - 1; x++) { s += Math.abs(data[(y * W + x) * 3]! - data[(y * W + x + 1) * 3]!); n++ }
    return s / n
  }

  it('restores detail a soft, relit, slightly moved picture lost — and leaves furniture alone', async () => {
    const floor: LaidTile = { face: await loadFace(await speckled(), 600, 600, 512), widthMm: 600, heightMm: 600 }
    const layers = renderLayers({ floor, walls: floor }, { kind: 'flat', room: STAGE_ROOM }, W, H)

    /* The "model's" picture: the layout gone soft, darker and warmer, two pixels off, with a sofa on the floor. */
    const soft = await sharp(await renderStage({ floor, walls: floor }, W, H)).blur(1.6).extend({ left: 2, top: 1, extendWith: 'copy' }).png().toBuffer()
    const sofa = { left: 600, top: 720, width: 400, height: 220 }
    const picture = await sharp(soft).extract({ left: 0, top: 0, width: W, height: H })
      .linear([0.86, 0.8, 0.7], [6, 4, 0])
      .composite([{ input: await sharp({ create: { width: sofa.width, height: sofa.height, channels: 3, background: { r: 70, g: 80, b: 110 } } }).png().toBuffer(), left: sofa.left, top: sofa.top }])
      .removeAlpha().raw().toBuffer()

    const out = lockTiles({ data: picture, width: W, height: H }, layers)
    expect(out.coverage).toBeGreaterThan(0.3)
    expect(out.shift).toBeGreaterThan(0.5)

    /* On the open wall the tile's marks are back… */
    expect(busy(out.data, 840, 240, 320, 160)).toBeGreaterThan(busy(picture, 840, 240, 320, 160) * 1.5)
    /* …the sofa is exactly as it was… */
    for (let y = sofa.top + 12; y < sofa.top + sofa.height - 12; y += 7) {
      for (let x = sofa.left + 12; x < sofa.left + sofa.width - 12; x += 7) {
        const i = (y * W + x) * 3
        expect(Math.abs(out.data[i]! - picture[i]!)).toBeLessThanOrEqual(2)
      }
    }
    /* …and the picture keeps its own light: the average colour has not moved. */
    const mean = (d: Buffer) => { let s = 0; for (let i = 0; i < d.length; i += 3) s += d[i]!; return s / (d.length / 3) }
    expect(Math.abs(mean(out.data) - mean(picture))).toBeLessThan(1.5)
  })

  it('changes nothing when the picture has nothing to do with the layout', async () => {
    const floor: LaidTile = { face: await loadFace(await speckled(), 600, 600, 512), widthMm: 600, heightMm: 600 }
    const layers = renderLayers({ floor }, { kind: 'flat', room: STAGE_ROOM }, W, H)
    const other = await sharp({ create: { width: W, height: H, channels: 3, background: { r: 40, g: 90, b: 60 }, noise: { type: 'gaussian', mean: 128, sigma: 40 } } })
      .removeAlpha().raw().toBuffer()
    const out = lockTiles({ data: other, width: W, height: H }, layers)
    expect(out.coverage).toBeLessThan(0.02)
  })
})
