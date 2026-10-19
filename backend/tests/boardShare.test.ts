import { describe, it, expect } from 'vitest'
import request from 'supertest'
import sharp from 'sharp'
import { app } from '../src/server.js'
import { createBundle } from '../src/repo/shares.js'
import { db } from '../src/db/client.js'
import { products } from '../src/db/schema.js'
import {
  aspectOf, composeBoard, isStrip, layoutBoard, BOARD_H, BOARD_W,
  type BoardLayout, type BoardTile, type Measure,
} from '../src/render/boardImage.js'
import { foldBoards, isBoard } from '../src/share/boards.js'

/*
  THE BOARD IMAGE AND THE SHARE BUILT FROM IT.

  The reference "Smart Share" document is one repeating unit — the board's
  picture, a card for every tile, the rooms made from it — and these tests pin
  the properties that make ours read as that unit rather than as a pile:
  nothing leaves the sheet, nothing overlaps, captions stay under their own
  tile, and the columns end together.

  The layout is exercised with a fake text measure, so none of it depends on
  which font the machine happens to have.
*/

const measure: Measure = (text, size, bold) => text.length * size * (bold ? 0.66 : 0.6)

const tile = (name: string, size: string, sizes: string[] = [size], surface = 'Matt'): BoardTile => ({
  name, size, sizes, surface, face: Buffer.alloc(0),
})

const MARGIN_X = 190   // 195, less a pixel or two of rounding
const MARGIN_TOP = 175
const MARGIN_BOTTOM = 99

function assertOnTheSheet(layout: BoardLayout) {
  for (const p of layout.panels) {
    expect(p.x).toBeGreaterThanOrEqual(MARGIN_X)
    expect(p.x + p.w).toBeLessThanOrEqual(BOARD_W - MARGIN_X)
    expect(p.y).toBeGreaterThanOrEqual(MARGIN_TOP)
    expect(p.y + p.h).toBeLessThanOrEqual(BOARD_H - MARGIN_BOTTOM)
  }
  for (const c of layout.captions) {
    expect(c.baseline).toBeLessThanOrEqual(BOARD_H - MARGIN_BOTTOM + 1)
  }
}

function assertNoOverlap(layout: BoardLayout) {
  const ps = layout.panels
  for (let i = 0; i < ps.length; i++) {
    for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i]!
      const b = ps[j]!
      const apart = a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.h <= b.y + 0.5 || b.y + b.h <= a.y + 0.5
      expect(apart, `panel ${i} overlaps panel ${j}`).toBe(true)
    }
  }
}

describe('reading a tile', () => {
  it('keeps a tile inside the proportions a column can carry', () => {
    expect(aspectOf('600x1200')).toBeCloseTo(0.5)
    expect(aspectOf('1200x600')).toBeCloseTo(2)
    expect(aspectOf('800x2600')).toBe(0.5)    // a long slab is cropped, not stretched thin
    expect(aspectOf('3000x600')).toBe(2)
    expect(aspectOf('600x600')).toBe(1)
    expect(aspectOf('not a size')).toBe(1)
  })

  it('draws a mini format as strips and a normal one as a panel', () => {
    expect(isStrip('75x300')).toBe(true)
    expect(isStrip('80x400')).toBe(true)
    expect(isStrip('200x200')).toBe(false)
    expect(isStrip('600x1200')).toBe(false)
  })
})

describe('laying a board out', () => {
  /* The tile mix of the reference board itself. */
  const reference = [
    tile('Engravia Décor Frost', '1200x2400', ['1200x2400'], 'Engravia'),
    tile('Sahara Snowflake', '800x2600', ['800x2600', '800x3200', '1200x1800', '1600x3200'], 'Polished, Matt'),
    tile('Pigmenta Marigold', '75x300', ['75x300'], 'Orro, Glimmer'),
    tile('Pezzolano Oyster', '1200x600', ['600x1200', '1200x1800', '1200x2400'], 'Super Matt'),
    tile('Pezzolano Wino', '600x1200', ['600x1200', '1200x1800', '1200x2400'], 'Super Matt'),
  ]

  it('cuts the reference mix into a wide column and a narrow one', () => {
    const layout = layoutBoard(reference, measure)
    expect(layout.columns).toBe(2)
    /* Five tiles, one of them two strips. */
    expect(layout.panels).toHaveLength(6)
    const widest = Math.max(...layout.panels.map((p) => p.w))
    const hero = layout.panels.find((p) => p.tile === 0)!
    expect(hero.w).toBeCloseTo(widest, 0)
  })

  it('stays on the sheet and never overlaps', () => {
    const layout = layoutBoard(reference, measure)
    assertOnTheSheet(layout)
    assertNoOverlap(layout)
  })

  it('draws the strip format square-cornered and staggered, as the reference does', () => {
    const strips = layoutBoard(reference, measure).panels.filter((p) => p.strip)
    expect(strips).toHaveLength(2)
    expect(strips.every((s) => s.radius === 0)).toBe(true)
    expect(strips[0]!.x).not.toBeCloseTo(strips[1]!.x, 0)
    expect(strips[0]!.w / strips[0]!.h).toBeCloseTo(4, 1)
  })

  it('rounds the panels of full-size tiles', () => {
    const rounded = layoutBoard(reference, measure).panels.filter((p) => !p.strip)
    expect(rounded.every((p) => p.radius > 40)).toBe(true)
  })

  it('ends the two columns together', () => {
    const layout = layoutBoard(reference, measure)
    const bottom = (left: boolean) => Math.max(
      ...layout.panels.filter((p) => (p.x + p.w / 2 < BOARD_W / 2) === left).map((p) => p.y + p.h),
    )
    expect(Math.abs(bottom(true) - bottom(false))).toBeLessThan(160)
  })

  it('puts every caption under its own panel', () => {
    const layout = layoutBoard(reference, measure)
    const panelBottom = new Map<number, number>()
    for (const p of layout.panels) {
      panelBottom.set(p.tile, Math.max(panelBottom.get(p.tile) ?? 0, p.y + p.h))
    }
    /* Captions come out grouped by tile, in tile order within a column. */
    let tileOfCaption = -1
    const seen = new Set<number>()
    for (const c of layout.captions) {
      const owner = [...panelBottom.entries()]
        .filter(([, bottom]) => bottom < c.baseline)
        .sort((a, b) => b[1] - a[1])[0]
      expect(owner, 'a caption with no panel above it').toBeTruthy()
      tileOfCaption = owner![0]
      seen.add(tileOfCaption)
    }
    expect(seen.size).toBe(reference.length)
  })

  it('shows a lone tile centred', () => {
    const layout = layoutBoard([tile('Only One', '600x1200')], measure)
    expect(layout.columns).toBe(1)
    const p = layout.panels[0]!
    expect(p.x + p.w / 2).toBeCloseTo(BOARD_W / 2, 0)
    assertOnTheSheet(layout)
  })

  it('shrinks to fit rather than running off the page', () => {
    const many = Array.from({ length: 8 }, (_, i) => tile(`Tile ${i + 1}`, '600x1200', ['600x1200', '800x1600', '1200x2400']))
    const layout = layoutBoard(many, measure)
    assertOnTheSheet(layout)
    assertNoOverlap(layout)
    expect(layout.panels).toHaveLength(8)
  })

  it('uses a different cut when the reference one would make stamps of them', () => {
    const seven = Array.from({ length: 7 }, (_, i) => tile(`Tile ${i + 1}`, '600x600'))
    const layout = layoutBoard(seven, measure)
    const smallest = Math.min(...layout.panels.map((p) => p.w))
    /* In a 1118/559 split the narrow column's panels would be ~240px wide. */
    expect(smallest).toBeGreaterThan(300)
    assertOnTheSheet(layout)
  })

  it('wraps a long list of formats rather than running it off the column', () => {
    const long = tile(
      'Sahara Snowflake', '800x2600',
      ['800x2600', '800x3200', '1200x1800', '1600x3200', '1200x2400', '600x1200', '800x1600'],
    )
    const layout = layoutBoard([tile('Hero', '1200x2400'), long], measure)
    const lines = layout.captions.filter((c) => c.baseline > 0)
    expect(lines.length).toBeGreaterThan(2)
    assertOnTheSheet(layout)
  })

  it('returns an empty layout for an empty board', () => {
    expect(layoutBoard([], measure)).toMatchObject({ panels: [], captions: [], columns: 0 })
  })
})

describe('composing the picture', () => {
  const swatch = (rgb: [number, number, number]) =>
    sharp({ create: { width: 64, height: 64, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer()

  it('produces a 2:3 JPEG the size of the reference board', async () => {
    const tiles: BoardTile[] = [
      { ...tile('Alpha', '1200x2400', ['1200x2400']), face: await swatch([200, 60, 60]) },
      { ...tile('Beta', '600x600', ['600x600', '1200x1200']), face: await swatch([60, 160, 80]) },
      { ...tile('Gamma', '75x300'), face: await swatch([240, 200, 90]) },
    ]
    const buf = await composeBoard(tiles)
    const meta = await sharp(buf).metadata()
    expect(meta.format).toBe('jpeg')
    expect(meta.width).toBe(BOARD_W)
    expect(meta.height).toBe(BOARD_H)

    /* Corner pixels are the reference's charcoal ground. */
    const { data } = await sharp(buf).extract({ left: 4, top: 4, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true })
    expect([...data].map((v) => Math.round(v / 8))).toEqual([0x37, 0x2f, 0x2d].map((v) => Math.round(v / 8)))
  })

  it('scales down for the PDF without changing its proportions', async () => {
    const buf = await composeBoard([{ ...tile('Alpha', '600x600'), face: await swatch([90, 90, 200]) }], { width: 540 })
    const meta = await sharp(buf).metadata()
    expect(meta.width).toBe(540)
    expect(meta.height).toBe(810)
  })

  it('paints the tiles it was given', async () => {
    /* A lone tile is centred on the sheet, so the middle of the sheet is the tile. */
    const buf = await composeBoard([{ ...tile('Red', '600x600'), face: await swatch([220, 30, 30]) }])
    const { data } = await sharp(buf).extract({ left: BOARD_W / 2, top: BOARD_H / 2, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true })
    expect(data[0]).toBeGreaterThan(180)   // red
    expect(data[1]).toBeLessThan(80)
  })
})

describe('folding a share into boards', () => {
  const design = (name: string) => ({
    kind: 'design',
    design: { id: name, kind: 'moodboard', name, items: [
      { kind: 'material', productId: 'p-a', z: 1 }, { kind: 'material', productId: 'p-b', z: 0 },
      { kind: 'material', productId: 'p-a', z: 2 },
    ] },
  })
  const render = (id: string) => ({
    kind: 'render', renderId: id,
    render: { id, name: `Render ${id}`, imageKey: `room/${id}`, productIds: ['p-c', 'p-d'] },
  })

  it('pairs a board with the mockups that follow it', () => {
    const out = foldBoards([design('One'), render('r1'), render('r2')])
    expect(out).toHaveLength(1)
    const b = out[0]!
    expect(isBoard(b)).toBe(true)
    if (isBoard(b)) {
      expect(b.title).toBe('One')
      expect(b.label).toBe('Moodboard')
      expect(b.renders.map((r) => r.render.id)).toEqual(['r1', 'r2'])
      /* Board order, once each: z 0 then 1 — p-a is not repeated. */
      expect(b.productIds).toEqual(['p-b', 'p-a'])
    }
  })

  it('builds a board from a mockup that has none before it', () => {
    const out = foldBoards([render('solo')])
    expect(out).toHaveLength(1)
    const b = out[0]!
    expect(isBoard(b) && b.label).toBe('Mockup')
    expect(isBoard(b) && b.productIds).toEqual(['p-c', 'p-d'])
  })

  it('does not carry a board across an unrelated section', () => {
    const out = foldBoards([design('One'), { kind: 'product', productId: 'p-z' }, render('r1')])
    expect(out).toHaveLength(3)
    expect(isBoard(out[0]!)).toBe(true)
    expect(out[1]).toMatchObject({ kind: 'product' })
    /* r1 follows a product, not the board, so it makes its own. */
    expect(isBoard(out[2]!) && out[2]!.title).toBe('Render r1')
  })

  it('keeps two boards separate', () => {
    const out = foldBoards([design('A'), render('r1'), design('B'), render('r2')])
    expect(out.filter(isBoard).map((b) => b.title)).toEqual(['A', 'B'])
    expect((out[1] as { renders: unknown[] }).renders).toHaveLength(1)
  })

  it('drops a mockup that was deleted or never kept', () => {
    const out = foldBoards([design('One'), { kind: 'render', renderId: 'gone' }])
    expect(out).toHaveLength(1)
    expect(isBoard(out[0]!) && out[0]!.renders).toHaveLength(0)
  })

  it('leaves every other kind exactly as it was', () => {
    const rest = [
      { kind: 'product', productId: 'p-1' }, { kind: 'collection', collectionId: 'c-1' },
      { kind: 'catalogue', catalogueId: 'k-1' }, { kind: 'room', roomId: 'r-1' },
    ]
    expect(foldBoards(rest)).toEqual(rest)
  })
})

/* ------------------------------------------------------------ over HTTP */

describe('the share, over HTTP', () => {
  const pdfBytes = (res: { body: unknown }) => res.body as Buffer

  async function share() {
    const rows = await db.select().from(products).limit(5)
    const items = rows.map((p, i) => ({
      id: `i${i}`, kind: 'material' as const, productId: p.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2, rot: 0, z: i,
    }))
    return createBundle({
      title: 'Board share',
      clientName: 'Test client',
      sections: [
        { kind: 'design', design: { id: 'd-1', kind: 'moodboard', name: 'Warm board', items } },
        { kind: 'product', productId: rows[0]!.id },
      ],
    })
  }

  it('shows the board as the reference does, on the phone page', async () => {
    const bundle = await share()
    const res = await request(app).get(`/s/${bundle.id}`)
    expect(res.status).toBe(200)
    expect(res.text).toContain('class="bd-sheet"')
    expect(res.text).toContain(`/s/${bundle.id}/board/0.jpg`)
    expect((res.text.match(/class="bd-tile"/g) ?? []).length).toBe(5)
    for (const label of ['Available Size', 'Available Surface', 'Collection Name']) {
      expect(res.text).toContain(label)
    }
  })

  it('serves the board picture, and revalidates it cheaply', async () => {
    const bundle = await share()
    const first = await request(app).get(`/s/${bundle.id}/board/0.jpg`).buffer().parse((r, cb) => {
      const chunks: Buffer[] = []
      r.on('data', (c: Buffer) => chunks.push(c))
      r.on('end', () => cb(null, Buffer.concat(chunks)))
    })
    expect(first.status).toBe(200)
    expect(first.headers['content-type']).toContain('image/jpeg')
    const meta = await sharp(pdfBytes(first)).metadata()
    expect([meta.width, meta.height]).toEqual([1080, 1620])

    const etag = first.headers.etag as string
    expect(etag).toBeTruthy()
    const again = await request(app).get(`/s/${bundle.id}/board/0.jpg`).set('If-None-Match', etag)
    expect(again.status).toBe(304)
  })

  it('does not invent a board that is not in the share', async () => {
    const bundle = await share()
    expect((await request(app).get(`/s/${bundle.id}/board/7.jpg`)).status).toBe(404)
    expect((await request(app).get(`/s/${bundle.id}/board/-1.jpg`)).status).toBe(404)
    expect((await request(app).get(`/s/nonexistent/board/0.jpg`)).status).toBe(404)
  })

  it('prints the board and its cards into the PDF', async () => {
    const bundle = await share()
    const res = await request(app).get(`/s/${bundle.id}/pdf`).buffer().parse((r, cb) => {
      const chunks: Buffer[] = []
      r.on('data', (c: Buffer) => chunks.push(c))
      r.on('end', () => cb(null, Buffer.concat(chunks)))
    })
    expect(res.status).toBe(200)
    const pdf = pdfBytes(res)
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    /* Cover, the board, the product, the back page. */
    const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length
    expect(pages).toBeGreaterThanOrEqual(4)
    /* The board is a picture, so the document carries at least one JPEG. */
    expect(pdf.toString('latin1')).toContain('/DCTDecode')
  })
})
