import { describe, it, expect } from 'vitest'
import { cellTile, type LaidTile } from '../src/ai/tileStage.js'
import { repaintAt, type PaintPlan } from '../src/ai/tileComposite.js'
import { resolvePlacements } from '../src/ai/mockups.js'

/*
  THE TILE'S DESIGN, KEPT — the three faults of the Nov 2026 living-room
  mockup, each pinned so it cannot come back.
*/

const face = (v: number) => ({ data: Buffer.alloc(4 * 4 * 3, v), width: 4, height: 4 })

describe('a combination lays whole tiles at their true size', () => {
  /* A laid photograph of 8 × 8 terracotta tiles: the face covers 2400 mm, one tile is 300. */
  const terracotta: LaidTile = { face: face(120), widthMm: 2400, heightMm: 2400, joints: false }
  const penny: LaidTile = { face: face(20), widthMm: 300, heightMm: 300, joints: false }
  const combo: LaidTile = { ...penny, widthMm: 300, heightMm: 300, mix: [penny, terracotta] }

  it('alternates the products cell by cell', () => {
    expect(cellTile(combo, 0.1, 0.1)).toBe(penny)
    expect(cellTile(combo, 0.4, 0.1)).toBe(terracotta)
    expect(cellTile(combo, 0.4, 0.4)).toBe(penny)
  })

  it('keeps each product at its OWN size — never its whole photograph squeezed into one cell', () => {
    expect(cellTile(combo, 0.4, 0.1).widthMm).toBe(2400)
  })
})

describe('admin defaults only combine where they must', () => {
  it('"use these tiles": wall tile on the walls, flexible tile on the feature wall, floor-only tiles share the floor', () => {
    const names = [
      { name: 'Black Penny Round', category: 'Wall & floor' }, { name: 'Emerald Metro', category: 'Wall' },
      { name: 'Tile-2', category: 'Floor' }, { name: 'Terracotta Square', category: 'Floor' },
    ]
    const r = resolvePlacements(['a', 'b', 'c', 'd'], {}, {}, 'use these tiles and make me a living room size of 16 x 16', names)
    expect(r.placements.map((p) => p.surface)).toEqual(['Feature wall', 'Walls', 'Floor', 'Floor'])
  })
})

describe('the tiles are painted again at full size, from the product', () => {
  /* A 4 × 4 plan scaled up to 8 × 8: identity geometry, full alpha, neutral light. */
  const plan = (shade: number, highlight = 0): PaintPlan => {
    const n = 16
    return {
      width: 4, height: 4,
      alpha: new Float32Array(n).fill(1), covered: new Uint8Array(n).fill(1),
      shade: [new Float32Array(n).fill(shade), new Float32Array(n).fill(shade), new Float32Array(n).fill(shade)],
      highlight: new Float32Array(n).fill(highlight),
      homs: [[1, [1, 0, 0, 0, 1, 0, 0, 0, 1]]],
    }
  }
  /* The full-size layout: a speckled pale tile — 240 with dark chips of 60. */
  const W = 8, H = 8
  const albedo = Buffer.alloc(W * H * 3)
  for (let i = 0; i < W * H; i++) albedo.fill(i % 5 === 0 ? 60 : 240, i * 3, i * 3 + 3)
  const layers = { width: W, height: H, albedo, surface: new Uint8Array(W * H).fill(1), plane: new Uint8Array(W * H).fill(1), foot: new Float32Array(W * H) }
  /* What the upscaler made of it: a flat, smeared grey. */
  const enlarged = { data: Buffer.alloc(W * H * 3, 180), width: W, height: H }

  it('replaces the upscaler’s smeared tile with the product’s own chips', () => {
    const out = repaintAt(enlarged, layers, plan(1)).data
    const px = (i: number) => out[i * 3]!
    /* A chip stays a dark chip; the ground stays pale. */
    expect(px(10)).toBeLessThan(80)
    expect(px(11)).toBeGreaterThan(200)
  })

  it('never clips a pale tile to plain white under bright light or a reflection', () => {
    const out = repaintAt(enlarged, layers, plan(1.5, 40)).data
    const ground = out[11 * 3]!, chip = out[10 * 3]!
    expect(ground).toBeLessThan(253)
    /* The chip is still clearly visible against the ground. */
    expect(ground - chip).toBeGreaterThan(80)
  })
})

describe('the tray sample is one whole tile, cut on the photograph’s own joints', () => {
  it('finds the joints of a laid photograph that does not start on one', async () => {
    const { jointPhase } = await import('../src/ai/tileStage.js')
    /* 4 tiles of 100 px across and down, joints (dark lines) at 30, 130, 230, 330 — offset 30 px. */
    const w = 400, h = 400, data = Buffer.alloc(w * h * 3, 200)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x - 30) % 100 === 0 || (y - 30) % 100 === 0) data.fill(40, (y * w + x) * 3, (y * w + x) * 3 + 3)
    const tile: LaidTile = { face: { data, width: w, height: h }, widthMm: 1200, heightMm: 1200, joints: false }
    const { u0 } = jointPhase(tile, 300, 300)
    /* 30 px of 400 is 90 mm of 1200: the sample starts on the joint, not across it. */
    expect(Math.abs(u0 - 90)).toBeLessThan(6)
  })
})
