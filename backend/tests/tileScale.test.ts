import { describe, it, expect } from 'vitest'
import { inferTileSize, scaleAnchors, TILE_RULEBOOK } from '../src/ai/tileRules.js'
import { buildPrompt } from '../src/ai/mockups.js'
import type { ApiProduct } from '../src/repo/catalogue.js'

/*
  STRICT TILE SCALING (Dec 2026): a stated size is locked; a missing one gets
  the standard format for its kind and surface, said in the brief; and every
  tile is measured against a doorway, a ceiling and a counter.
*/

const face = (over: Partial<{ name: string; type: string; description: string }> = {}) =>
  ({ name: 'Tile', type: 'Porcelain', description: '', ...over })

describe('a tile with no size gets the standard one for its kind', () => {
  it('square face: 600 × 600, but 300 × 300 on a bathroom floor', () => {
    expect(inferTileSize(face(), 'Floor', 'a calm living room').size).toBe('600x600')
    expect(inferTileSize(face(), 'Floor', 'a small bathroom').size).toBe('300x300')
    expect(inferTileSize(face(), 'Walls', 'a small bathroom').size).toBe('600x600')
  })
  it('a 1:2 face: 600 × 1200 on floors and feature walls, 300 × 600 on other walls', () => {
    expect(inferTileSize(face(), 'Floor', 'kitchen', 2).size).toBe('600x1200')
    expect(inferTileSize(face(), 'Feature wall', 'lounge', 2).size).toBe('600x1200')
    expect(inferTileSize(face(), 'Walls', 'bathroom', 2).size).toBe('300x600')
  })
  it('plank, metro and mosaic', () => {
    expect(inferTileSize(face({ name: 'Oak plank' }), 'Floor', '').size).toBe('200x1200')
    expect(inferTileSize(face(), 'Floor', '', 5).size).toBe('200x1200')
    expect(inferTileSize(face({ name: 'White metro' }), 'Walls', '').size).toBe('75x150')
    expect(inferTileSize(face({ type: 'Mosaic' }), 'Walls', '').size).toBe('100x300')
    expect(inferTileSize(face(), 'Backsplash', 'kitchen').size).toBe('100x300')
  })
})

describe('scale anchors against things of known size', () => {
  it('doorway: 1.5 tiles of 600, 3 of 300, one 1200 tile is wider', () => {
    expect(scaleAnchors([600, 600], 'Floor')).toContain('exactly 1.5 tiles span the width of a standard 900 mm doorway')
    expect(scaleAnchors([300, 300], 'Floor')).toContain('exactly 3 tiles span the width of a standard 900 mm doorway')
    expect(scaleAnchors([1200, 600], 'Floor')).toContain('a single tile is wider than a standard 900 mm doorway')
  })
  it('wall height: 2.2 to 2.5 tiles of 600 × 1200 upright, 9 to 10 courses of 300 × 600', () => {
    expect(scaleAnchors([600, 1200], 'Walls')).toContain('stack 2.2 to 2.5 full tiles from floor to a 2.7–3 m ceiling')
    expect(scaleAnchors([600, 300], 'Walls')).toContain('stack 9 to 10 courses from floor to a 2.7–3 m ceiling')
  })
  it('counter: a 600 mm tile reaches two-thirds of it', () => {
    expect(scaleAnchors([600, 600], 'Backsplash')).toContain('reaches two-thirds of the height of an 850–900 mm kitchen counter')
  })
  it('a floor has no wall-height or counter anchor', () => {
    expect(scaleAnchors([600, 600], 'Floor')).not.toContain('ceiling')
  })
})

describe('the rulebook and the brief', () => {
  it('carries the new rules', () => {
    for (const rule of ['B12.', 'B13.', 'B14.', 'B15.', 'D8.']) expect(TILE_RULEBOOK).toContain(rule)
    expect(TILE_RULEBOOK).toContain('2–3 mm')
    expect(TILE_RULEBOOK).toContain('Never stretch a square tile into a rectangle')
  })

  const tile = (over: Partial<ApiProduct>): ApiProduct => ({
    id: 'p', name: 'Tile', code: 'T-1', collectionId: 'c', brand: '', category: '', pattern: '',
    type: 'Porcelain', finish: 'Matt', colour: 'Grey', size: '600x600', thickness: '9mm', description: '',
    sizes: [], finishes: [], images: [], status: 'published', availability: '', availabilityNote: '',
    ...over,
  } as unknown as ApiProduct)

  it('locks a stated size and states the anchors', () => {
    const prompt = buildPrompt({ description: 'a living room', hasRoom: true, placed: [{ surface: 'Floor', product: tile({}) }] })
    expect(prompt).toContain('as stated — locked')
    expect(prompt).toContain('Scale anchors: exactly 1.5 tiles span the width of a standard 900 mm doorway')
  })

  it('names the size it chose when the catalogue gives none', () => {
    const prompt = buildPrompt({ description: 'a small bathroom', hasRoom: true, placed: [{ surface: 'Floor', product: tile({ size: '' }) }] })
    expect(prompt).toContain('Size: not given in the catalogue — laid as')
    expect(prompt).toContain('300 × 300 mm')
    expect(prompt).toContain('exactly 3 tiles span the width')
  })
})
