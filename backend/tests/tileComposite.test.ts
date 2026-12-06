import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { renderLayers, renderStage, loadFace, STAGE_ROOM, type LaidTile } from '../src/ai/tileStage.js'
import { compositeTiles } from '../src/ai/tileComposite.js'

/*
  TILE COMPOSITING, on a picture whose answer is known: the layout itself,
  with its floor redrawn as a WRONG pattern (a big checker), a bed standing
  on it, and masks as a vision model would give them.
*/
const W = 720, H = 480

async function checker(n: number) {
  const S = 240, px = Buffer.alloc(S * S * 3)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const v = ((Math.floor((x * n) / S) + Math.floor((y * n) / S)) % 2) ? 30 : 210
    px.set([v, v - 8, v - 16], (y * S + x) * 3)
  }
  return sharp(px, { raw: { width: S, height: S, channels: 3 } }).png().toBuffer()
}

async function scene() {
  const floor: LaidTile = { face: await loadFace(await checker(6), 300, 300, 240), widthMm: 300, heightMm: 300, printed: true }
  const walls: LaidTile = { face: await loadFace(await checker(2), 300, 300, 240), widthMm: 300, heightMm: 300 }
  const surfaces = { floor, walls }
  const layers = renderLayers(surfaces, { kind: 'flat', room: STAGE_ROOM }, W, H, { visibleJoints: true })
  const stage = await sharp(await renderStage(surfaces, W, H, STAGE_ROOM)).removeAlpha().raw().toBuffer()
  /* The model's picture: the floor as a big wrong checker, a bed on it. */
  const pic = Buffer.from(stage)
  for (let i = 0; i < W * H; i++) {
    if (layers.plane[i] === 1) { const x = i % W, y = (i / W) | 0; const v = ((Math.floor(x / 12) + Math.floor(y / 8)) % 2) ? 40 : 200; pic.set([v, v - 8, v - 16], i * 3) }
  }
  const bed = { x: 280, y: 330, w: 200, h: 100 }
  for (let y = bed.y; y < bed.y + bed.h; y++) for (let x = bed.x; x < bed.x + bed.w; x++) pic.set([90, 104, 122], (y * W + x) * 3)
  /* Masks: floor, one id per wall plane, the bed. */
  const masks = new Uint8Array(W * H)
  for (let i = 0; i < W * H; i++) { const p = layers.plane[i]!; masks[i] = p === 1 ? 1 : p >= 3 ? 7 + p : 0 }
  for (let y = bed.y; y < bed.y + bed.h; y++) for (let x = bed.x; x < bed.x + bed.w; x++) masks[y * W + x] = 3
  return { layers, stage, pic, masks, bed }
}

describe('tile compositing with surface masks', () => {
  it('repaints a wrongly drawn floor with the true tile, and leaves the bed alone', async () => {
    const { layers, stage, pic, masks, bed } = await scene()
    const out = compositeTiles({ data: pic, width: W, height: H }, layers, { data: stage, width: W, height: H }, { masks })
    expect(out.applied).toBe(true)
    /* The floor now carries the TRUE pattern: correlated with the layout, where the model's floor was not. */
    /* Best over a one-pixel slide: a fine checker is very sensitive to a pixel, which is invisible at full size. */
    const ncc = (a: Buffer) => {
      let best = -1
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0
        for (let i = 0; i < W * H; i += 3) {
          if (layers.plane[i] !== 1 || masks[i] !== 1 || ((i / W) | 0) < 380 || ((i / W) | 0) > H - 3) continue
          const j = i + dy * W + dx
          const x = a[i * 3]!, y = layers.albedo[j * 3]!
          n++; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y
        }
        best = Math.max(best, (sab - sa * sb / n) / Math.sqrt((saa - sa * sa / n) * (sbb - sb * sb / n)))
      }
      return best
    }
    expect(ncc(pic)).toBeLessThan(0.3)
    expect(ncc(out.data)).toBeGreaterThan(0.7)
    /* The bed is exactly as drawn. */
    for (let y = bed.y + 8; y < bed.y + bed.h - 8; y += 5) for (let x = bed.x + 8; x < bed.x + bed.w - 8; x += 5) {
      const i = (y * W + x) * 3
      expect(Math.abs(out.data[i]! - pic[i]!)).toBeLessThanOrEqual(2)
    }
  })

  it('leaves the picture as drawn when a wall in it spans two layout walls (the corner moved)', async () => {
    const { layers, stage, pic, masks } = await scene()
    /* One wall id for every wall plane: as if the picture's corner were elsewhere. */
    for (let i = 0; i < W * H; i++) if (masks[i]! >= 10) masks[i] = 10
    const out = compositeTiles({ data: pic, width: W, height: H }, layers, { data: stage, width: W, height: H }, { masks })
    expect(out.applied).toBe(false)
    expect(out.data).toBe(pic)
  })
})

describe('protected objects — mirrors, glass, fittings', () => {
  it('never tiles a mirror, even one that reflects the tiled wall exactly', async () => {
    const { layers, stage, pic, masks } = await scene()
    /* A mirror on the back wall whose glass shows the wall itself — to colour and texture it IS wall. */
    const mirror = { x: 300, y: 120, w: 80, h: 80 }
    const classes = new Uint8Array(W * H)
    for (let y = mirror.y; y < mirror.y + mirror.h; y++) for (let x = mirror.x; x < mirror.x + mirror.w; x++) {
      const i = y * W + x
      expect(layers.plane[i]).toBe(3)
      masks[i] = 3; classes[i] = 2
    }
    const out = compositeTiles({ data: pic, width: W, height: H }, layers, { data: stage, width: W, height: H }, { masks, classes })
    expect(out.applied).toBe(true)
    expect(out.validation).toMatchObject({ protectedLeak: 0, solidLeak: 0 })
    expect(out.validation!.protectedPx).toBe(mirror.w * mirror.h)
    /* Every mirror pixel is exactly as the model drew it, and no tile reaches it. */
    for (let y = mirror.y; y < mirror.y + mirror.h; y++) for (let x = mirror.x; x < mirror.x + mirror.w; x++) {
      const i = y * W + x
      expect(out.plan!.alpha[i]).toBe(0)
      for (let c = 0; c < 3; c++) expect(out.data[i * 3 + c]).toBe(pic[i * 3 + c])
    }
  })

  it('reads mirrors, glass and fittings as protected, plants as sparse, furniture as solid', async () => {
    const { objectClass, OBJECT_PROTECTED, OBJECT_SPARSE, OBJECT_SOLID, OBJECT_TRANSPARENT } = await import('../src/ai/surfaceMasks.js')
    for (const l of ['round mirror', 'window', 'tap', 'shower head', 'flush plate', 'tv', 'shower screen frame']) expect(objectClass(l)).toBe(OBJECT_PROTECTED)
    for (const l of ['glass shower screen', 'glass panel', 'shower enclosure']) expect(objectClass(l)).toBe(OBJECT_TRANSPARENT)
    for (const l of ['potted plant', 'wooden chair', 'towel rack']) expect(objectClass(l)).not.toBe(OBJECT_SOLID)
    expect(objectClass('fiddle leaf plant')).toBe(OBJECT_SPARSE)
    for (const l of ['vanity', 'toilet', 'sofa', 'bed']) expect(objectClass(l)).toBe(OBJECT_SOLID)
  })
})

/*
  THE WHITE STREAK ON THE EMERALD WALL (living room, Nov 2026). The AI drew a
  bright window-glare streak down a glossy green wall — with its own tiles in
  it, laid differently. The vision model rightly called it WALL. The composite
  must put the true tile there (its pattern, its joints) and carry the glare
  only as light on it — not keep the AI's own white tiles in a feathered patch
  beside the true ones, which is what it did. Furniture edges keep their
  protection, and so does an unmasked rug on a floor.
*/
async function greenWallScene() {
  const S = 240, px = Buffer.alloc(S * S * 3)
  /* An emerald brick: green faces, thin pale joints (as on the real metro, a few per cent of the face), a running bond. */
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const row = Math.floor(y / 40), off = row % 2 ? 40 : 0
    const joint = y % 40 < 1 || (x + off) % 80 < 1
    px.set(joint ? [170, 178, 172] : [24 + (x % 7), 92 + (y % 9), 60], (y * S + x) * 3)
  }
  const walls: LaidTile = { face: await loadFace(await sharp(px, { raw: { width: S, height: S, channels: 3 } }).png().toBuffer(), 300, 300, 240), widthMm: 300, heightMm: 300 }
  const floor: LaidTile = { face: await loadFace(await checker(2), 600, 600, 240), widthMm: 600, heightMm: 600 }
  const surfaces = { floor, walls }
  const layers = renderLayers(surfaces, { kind: 'flat', room: STAGE_ROOM }, W, H, { visibleJoints: true })
  const stage = await sharp(await renderStage(surfaces, W, H, STAGE_ROOM)).removeAlpha().raw().toBuffer()
  const pic = Buffer.from(stage)
  const masks = new Uint8Array(W * H)
  for (let i = 0; i < W * H; i++) { const p = layers.plane[i]!; masks[i] = p === 1 ? 1 : p >= 3 ? 7 + p : 0 }
  return { layers, stage, pic, masks }
}

describe('a glare streak the AI drew on an open tiled wall', () => {
  it('takes the true tile, with the glare carried as light — not the AI’s own white tiles', async () => {
    const { layers, stage, pic, masks } = await greenWallScene()
    /* The streak: near-white, with the AI's OWN joints (a stack bond), on the back wall; the masks say wall. */
    const streak = { x: 250, y: 110, w: 26, h: 130 }
    for (let y = streak.y; y < streak.y + streak.h; y++) for (let x = streak.x; x < streak.x + streak.w; x++) {
      const i = y * W + x
      expect(layers.plane[i]).toBe(3)
      pic.set(y % 11 < 1 || x === streak.x + 13 ? [70, 80, 75] : [228, 236, 232], i * 3)
    }
    const out = compositeTiles({ data: pic, width: W, height: H }, layers, { data: stage, width: W, height: H }, { masks })
    expect(out.applied).toBe(true)
    const a = out.plan!.alpha
    /* Inside the streak, clear of its soft edge: the true tile goes on. */
    let painted = 0, n = 0, lumOut = 0, lumTrue = 0
    for (let y = streak.y + 8; y < streak.y + streak.h - 8; y++) for (let x = streak.x + 5; x < streak.x + streak.w - 5; x++) {
      const i = y * W + x
      n++; if (a[i]! > 0.9) painted++
      lumOut += (out.data[i * 3]! + out.data[i * 3 + 1]! + out.data[i * 3 + 2]!) / 3
      lumTrue += (layers.albedo[i * 3]! + layers.albedo[i * 3 + 1]! + layers.albedo[i * 3 + 2]!) / 3
    }
    expect(painted / n).toBeGreaterThan(0.95)
    /* It shows the TRUE pattern: the output's green channel follows the layout's, not the AI's white stack bond. */
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, m = 0
    for (let y = streak.y + 8; y < streak.y + streak.h - 8; y++) for (let x = streak.x + 5; x < streak.x + streak.w - 5; x++) {
      const i = y * W + x, p = out.data[i * 3 + 1]!, q = layers.albedo[i * 3 + 1]!
      m++; sa += p; sb += q; saa += p * p; sbb += q * q; sab += p * q
    }
    expect((sab - sa * sb / m) / Math.sqrt((saa - sa * sa / m) * (sbb - sb * sb / m))).toBeGreaterThan(0.6)
    /* The glare is kept as light — a little brighter than the plain tile — never as the AI's near-white. */
    expect(lumOut / n).toBeGreaterThan(lumTrue / n)
    expect(lumOut / n).toBeLessThan(150)
    /* Recorded: wall pixels painted although the AI's colour there was not the tile's. */
    expect(out.validation!.overruledPx).toBeGreaterThan(streak.w * streak.h * 0.5)
  })

  it('never tiles over a TV the masks missed, nor a flat white panel — only glare is overruled', async () => {
    const { layers, stage, pic, masks } = await greenWallScene()
    /* A TV on the back wall that the vision model did not outline (live 2K run, Nov 2026): darker than the tile. */
    const tv = { x: 300, y: 130, w: 110, h: 64 }
    for (let y = tv.y; y < tv.y + tv.h; y++) for (let x = tv.x; x < tv.x + tv.w; x++) { expect(layers.plane[y * W + x]).toBe(3); pic.set([38, 40, 44], (y * W + x) * 3) }
    /* A flat white panel, also unoutlined: brighter, but no joints show through it. */
    const panel = { x: 200, y: 120, w: 50, h: 80 }
    for (let y = panel.y; y < panel.y + panel.h; y++) for (let x = panel.x; x < panel.x + panel.w; x++) { expect(layers.plane[y * W + x]).toBe(3); pic.set([236, 236, 234], (y * W + x) * 3) }
    const out = compositeTiles({ data: pic, width: W, height: H }, layers, { data: stage, width: W, height: H }, { masks })
    const a = out.plan!.alpha
    for (const r of [tv, panel]) for (let y = r.y + 8; y < r.y + r.h - 8; y += 3) for (let x = r.x + 8; x < r.x + r.w - 8; x += 3) {
      const i = y * W + x
      expect(a[i], `${r === tv ? 'TV' : 'panel'} pixel ${x},${y}`).toBeLessThan(0.05)
      for (let c = 0; c < 3; c++) expect(out.data[i * 3 + c]).toBe(pic[i * 3 + c])
    }
  })

  it('still spares the edge of a sofa drawn wider than its outline, and an unmasked rug on the floor', async () => {
    const { layers, stage, pic, masks } = await greenWallScene()
    /* A sofa against the back wall: outlined 6 px tight on its left side. */
    const sofa = { x: 420, y: 200, w: 120, h: 60 }
    const classes = new Uint8Array(W * H)
    for (let y = sofa.y; y < sofa.y + sofa.h; y++) for (let x = sofa.x; x < sofa.x + sofa.w; x++) {
      const i = y * W + x
      pic.set([200, 196, 188], i * 3)
      if (x >= sofa.x + 6) { masks[i] = 3; classes[i] = 1 }
    }
    /* A rug on the floor that the masks missed: a red the floor tile never has. */
    const rug = { x: 300, y: 400, w: 120, h: 40 }
    for (let y = rug.y; y < rug.y + rug.h; y++) for (let x = rug.x; x < rug.x + rug.w; x++) pic.set([170, 40, 40], (y * W + x) * 3)
    const out = compositeTiles({ data: pic, width: W, height: H }, layers, { data: stage, width: W, height: H }, { masks, classes })
    expect(out.validation).toMatchObject({ protectedLeak: 0, solidLeak: 0 })
    const a = out.plan!.alpha
    /* The sofa's uncovered fringe, beside its outline: left as drawn. */
    for (let y = sofa.y + 10; y < sofa.y + sofa.h - 10; y += 4) expect(a[y * W + sofa.x + 2]).toBeLessThan(0.05)
    /* The rug: left as drawn. */
    for (let y = rug.y + 8; y < rug.y + rug.h - 8; y += 4) for (let x = rug.x + 8; x < rug.x + rug.w - 8; x += 8) expect(a[y * W + x]).toBeLessThan(0.05)
  })
})

/*
  THE LIVING ROOM OF 22 NOV 2026: a right wall the vision model outlined as a
  thin diagonal wedge (painted as a "sunbeam" band), a sofa arm its outline
  left out (painted over with the wall tile), and the TV's soft shadow lost
  (a hard dark silhouette beside the screen).
*/
describe('outlines that are not what they say', () => {
  it('leaves a wall as drawn when its outline covers only a sliver of it — never a painted wedge', async () => {
    const { layers, stage, pic, masks } = await scene()
    /* The right wall (plane 5): only a thin diagonal wedge of it labelled wall, the rest nothing. */
    let planePx = 0
    for (let i = 0; i < W * H; i++) {
      if (layers.plane[i] !== 5) continue
      planePx++
      const x = i % W, y = (i / W) | 0
      const onWedge = Math.abs((x - 600) - (y - 60) * 0.25) < 12
      masks[i] = onWedge ? 12 : 0
    }
    expect(planePx).toBeGreaterThan(W * H * 0.02)
    const out = compositeTiles({ data: pic, width: W, height: H }, layers, { data: stage, width: W, height: H }, { masks })
    expect(out.applied).toBe(true)
    expect(out.outlined![5]).toBeLessThan(0.6)
    expect(out.note).toMatch(/right wall .* left as drawn/)
    for (let i = 0; i < W * H; i++) if (layers.plane[i] === 5) expect(out.plan!.alpha[i]).toBe(0)
    /* The walls whose outlines are whole are still painted. */
    expect(out.outlined![3]).toBeGreaterThan(0.9)
  })

  it('never paints over furniture the outlines missed when it is unlike the tile in colour and texture', async () => {
    /* A multicolour mosaic wall (orange, brown, beige, pink cells) — so wide in hue that a beige sofa passes the hue test. */
    const S = 240, px = Buffer.alloc(S * S * 3)
    const cols = [[190, 100, 60], [110, 60, 40], [215, 190, 160], [220, 150, 130]]
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) px.set(cols[(Math.floor(x / 8) * 7 + Math.floor(y / 8) * 3) % 4]!, (y * S + x) * 3)
    const walls: LaidTile = { face: await loadFace(await sharp(px, { raw: { width: S, height: S, channels: 3 } }).png().toBuffer(), 300, 300, 240), widthMm: 300, heightMm: 300 }
    const floor: LaidTile = { face: await loadFace(await checker(2), 600, 600, 240), widthMm: 600, heightMm: 600 }
    const layers = renderLayers({ floor, walls }, { kind: 'flat', room: STAGE_ROOM }, W, H, { visibleJoints: true })
    const stage = await sharp(await renderStage({ floor, walls }, W, H, STAGE_ROOM)).removeAlpha().raw().toBuffer()
    const pic = Buffer.from(stage)
    const masks = new Uint8Array(W * H)
    for (let i = 0; i < W * H; i++) { const p = layers.plane[i]!; masks[i] = p === 1 ? 1 : p >= 3 ? 7 + p : 0 }
    /* A flat beige sofa arm on the back wall, unoutlined. */
    const arm = { x: 250, y: 150, w: 60, h: 70 }
    for (let y = arm.y; y < arm.y + arm.h; y++) for (let x = arm.x; x < arm.x + arm.w; x++) { expect(layers.plane[y * W + x]).toBe(3); pic.set([200, 196, 188], (y * W + x) * 3) }
    const out = compositeTiles({ data: pic, width: W, height: H }, layers, { data: stage, width: W, height: H }, { masks })
    for (let y = arm.y + 10; y < arm.y + arm.h - 10; y += 4) for (let x = arm.x + 10; x < arm.x + arm.w - 10; x += 4) {
      expect(out.plan!.alpha[y * W + x], `arm pixel ${x},${y}`).toBeLessThan(0.05)
    }
  })

  it('carries an object’s soft shadow onto the true tile, so the kept band beside it leaves no hard edge', async () => {
    const { layers, stage, pic, masks } = await greenWallScene()
    /* A TV on the back wall, outlined; the AI drew its soft shadow on the wall to its left. */
    const tv = { x: 380, y: 140, w: 120, h: 70 }
    const classes = new Uint8Array(W * H)
    for (let y = tv.y; y < tv.y + tv.h; y++) for (let x = tv.x; x < tv.x + tv.w; x++) { const i = y * W + x; masks[i] = 3; classes[i] = 1; pic.set([30, 30, 32], i * 3) }
    for (let y = tv.y; y < tv.y + tv.h; y++) for (let x = tv.x - 90; x < tv.x; x++) {
      const i = y * W + x, k = 0.5 + 0.5 * Math.min(1, (tv.x - x) / 90)
      for (let c = 0; c < 3; c++) pic[i * 3 + c] = Math.round(pic[i * 3 + c]! * k)
    }
    const out = compositeTiles({ data: pic, width: W, height: H }, layers, { data: stage, width: W, height: H }, { masks, classes })
    const lum = (x0: number, x1: number) => {
      let s = 0, n = 0
      for (let y = tv.y + 15; y < tv.y + tv.h - 15; y++) for (let x = x0; x < x1; x++) { const i = (y * W + x) * 3; s += 0.299 * out.data[i]! + 0.587 * out.data[i + 1]! + 0.114 * out.data[i + 2]!; n++ }
      return s / n
    }
    /* Just outside the TV's margin the true tile is in the TV's shadow; well away it is not. */
    expect(lum(tv.x - 35, tv.x - 22)).toBeLessThan(lum(tv.x - 170, tv.x - 130) * 0.9)
    /* The TV itself: never painted (a few feathered edge pixels are found and cleared by validation). */
    for (let y = tv.y + 6; y < tv.y + tv.h - 6; y += 4) for (let x = tv.x + 6; x < tv.x + tv.w - 6; x += 4) expect(out.plan!.alpha[y * W + x]).toBe(0)
    expect(out.validation!.protectedLeak).toBe(0)
  })
})

describe('glass: the wall behind it takes the true tile, the glass itself stays', () => {
  it('paints the wall behind a glass pane, keeps its edges, and leaves a towel seen through it alone', async () => {
    const { layers, stage, pic, masks } = await scene()
    const pane = { x: 200, y: 100, w: 120, h: 180 }, towel = { x: 240, y: 160, w: 30, h: 50 }
    const classes = new Uint8Array(W * H)
    for (let y = pane.y; y < pane.y + pane.h; y++) for (let x = pane.x; x < pane.x + pane.w; x++) { masks[y * W + x] = 3; classes[y * W + x] = 4 }
    for (let y = towel.y; y < towel.y + towel.h; y++) for (let x = towel.x; x < towel.x + towel.w; x++) {
      const i = y * W + x; classes[i] = 1; pic.set([250, 250, 245], i * 3)
    }
    const out = compositeTiles({ data: pic, width: W, height: H }, layers, { data: stage, width: W, height: H }, { masks, classes })
    expect(out.validation).toMatchObject({ protectedLeak: 0, solidLeak: 0 })
    const a = out.plan!.alpha
    /* Inside the pane, clear of its edges and of the towel: the true tile. */
    expect(a[(pane.y + 130) * W + pane.x + 90]).toBeGreaterThan(0.5)
    /* The pane's edge: kept. */
    expect(a[(pane.y + 90) * W + pane.x]).toBe(0)
    /* The towel behind the glass: exactly as drawn. */
    const t = (towel.y + 20) * W + towel.x + 15
    expect(a[t]).toBe(0)
    expect([out.data[t * 3], out.data[t * 3 + 1], out.data[t * 3 + 2]]).toEqual([250, 250, 245])
  })
})
