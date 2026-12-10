import { describe, it, expect, afterEach } from 'vitest'
import { estimateCost, generateImage, maxCostUsd } from '../src/ai/imageGen.js'
import { costFromUsage, isNative, picturePriceUsd, requestedImageSize } from '../src/ai/imageConfig.js'
import { resolvePlacements, surfaceOf } from '../src/ai/mockups.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const ref = (label: string) => ({ data: png, mime: 'image/png' as const, label })
const realFetch = globalThis.fetch
let sent: { imageConfig: { imageSize: string } } | null = null
const stub = () => {
  globalThis.fetch = (async (_u: unknown, init?: RequestInit) => {
    sent = JSON.parse(String(init!.body)).generationConfig
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png.toString('base64') } }] } }] }), { status: 200 })
  }) as typeof fetch
}
const KEYS = ['IMAGE_AI_PROVIDER', 'GEMINI_API_KEY', 'IMAGE_AI_SIZE', 'IMAGE_AI_MAX_COST_USD', 'IMAGE_AI_THINKING', 'IMAGE_AI_MODEL']
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
afterEach(() => {
  globalThis.fetch = realFetch
  /* Put back what backend/.env set, so no other test file sees this one's settings. */
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
})
/* These cases are about Nano Banana 2's prices, whatever backend/.env names: the model is pinned. */
const gemini = (model = 'gemini-3.1-flash-image') => {
  process.env.IMAGE_AI_PROVIDER = 'gemini'; process.env.GEMINI_API_KEY = 'g-test'; process.env.IMAGE_AI_MODEL = model
  for (const k of ['IMAGE_AI_SIZE', 'IMAGE_AI_MAX_COST_USD', 'IMAGE_AI_THINKING']) delete process.env[k]
}
const mockup = { prompt: 'x'.repeat(2600), system: 'y'.repeat(5000), images: [ref('layout'), ref('t1'), ref('t2')], aspect: '3:2' as const, extraCostUsd: 0.02 }

describe('the $0.10 per-image cap', () => {
  it('defaults to $0.10, and a 1K mockup with its mask calls fits under it', () => {
    gemini()
    expect(maxCostUsd()).toBe(0.10)
    const usd = estimateCost(mockup, '1K')
    expect(usd).toBeGreaterThan(0.07)
    expect(usd).toBeLessThanOrEqual(0.10)
  })

  it('asks 1K when 2K is set but would break the cap', async () => {
    gemini(); process.env.IMAGE_AI_SIZE = '2K'; stub()
    const out = await generateImage(mockup)
    expect(sent!.imageConfig.imageSize).toBe('1K')
    expect(out.size).toBe('1K')
    expect(out.estimatedUsd!).toBeLessThanOrEqual(0.10)
  })

  it('generates at 2K when the cap allows it', async () => {
    gemini(); process.env.IMAGE_AI_SIZE = '2K'; process.env.IMAGE_AI_MAX_COST_USD = '0.13'; stub()
    const out = await generateImage(mockup)
    expect(sent!.imageConfig.imageSize).toBe('2K')
    expect(out.size).toBe('2K')
  })

  it('refuses rather than overspends when nothing fits', async () => {
    gemini(); process.env.IMAGE_AI_MAX_COST_USD = '0.05'; stub()
    await expect(generateImage(mockup)).rejects.toThrow(/over the \$0.05 limit/)
  })

  it('says so when the cap steps a 2K request down — the size asked for is kept beside the size used', async () => {
    gemini(); process.env.IMAGE_AI_SIZE = '2K'; stub()
    const out = await generateImage(mockup)
    expect(out.requestedSize).toBe('2K')
    expect(out.size).toBe('1K')
    expect(out.sizeNote).toMatch(/IMAGE_AI_SIZE=2K .* generated at 1K/)
  })
})

describe('Nano Banana 3 — the default model', () => {
  it('prices a picture at Google’s Nano Banana 3 rates', () => {
    expect(picturePriceUsd('gemini-nano-banana-3', '1K')).toBeCloseTo(0.0336, 4)
    expect(picturePriceUsd('gemini-nano-banana-3', '2K')).toBeCloseTo(0.0504, 4)
    expect(picturePriceUsd('gemini-nano-banana-3', '4K')).toBeCloseTo(0.1130, 3)
    expect(picturePriceUsd('gemini-nano-banana-3', '8K')).toBeCloseTo(0.3402, 4)
  })

  it('fits a 2K mockup under the $0.10 cap', () => {
    gemini('gemini-nano-banana-3'); process.env.IMAGE_AI_SIZE = '2K'
    expect(estimateCost(mockup, '2K', false, 'gemini-nano-banana-3')).toBeLessThanOrEqual(0.10)
  })
})

describe('Nano Banana 2.1 — its own prices, native 2K', () => {
  it('prices a picture from Google’s Nano Banana 2.1 rates, not Nano Banana 2’s', () => {
    expect(picturePriceUsd('gemini-nano-banana-2.1', '1K')).toBeCloseTo(0.0336, 4)
    expect(picturePriceUsd('gemini-nano-banana-2.1', '2K')).toBeCloseTo(0.0504, 4)
    expect(picturePriceUsd('gemini-3.1-flash-image', '2K')).toBeCloseTo(0.1008, 4)
    /* An unknown model is costed at the dearer table. */
    expect(picturePriceUsd('some-new-image-model', '1K')).toBeCloseTo(0.0672, 4)
  })

  it('asks for native 2K under the existing $0.10 cap — the cap is not raised', async () => {
    gemini('gemini-nano-banana-2.1'); process.env.IMAGE_AI_SIZE = '2K'; stub()
    expect(estimateCost(mockup, '2K', false, 'gemini-nano-banana-2.1')).toBeLessThanOrEqual(0.10)
    const out = await generateImage(mockup)
    expect(maxCostUsd()).toBe(0.10)
    expect(sent!.imageConfig.imageSize).toBe('2K')
    expect(out.requestedSize).toBe('2K')
    expect(out.size).toBe('2K')
    expect(out.sizeNote).toBeUndefined()
  })

  it('keeps 1K as the default when IMAGE_AI_SIZE is unset', async () => {
    gemini('gemini-nano-banana-2.1'); stub()
    const out = await generateImage(mockup)
    expect(sent!.imageConfig.imageSize).toBe('1K')
    expect(out.size).toBe('1K')
  })

  it('never reports a small picture as native: the returned pixels are measured', async () => {
    gemini('gemini-nano-banana-2.1'); process.env.IMAGE_AI_SIZE = '2K'; stub()
    const out = await generateImage(mockup)
    expect(out.outputPx).toEqual({ width: 1, height: 1, native: false })
    expect(isNative('2K', 2528, 1696)).toBe(true)
    expect(isNative('2K', 1264, 848)).toBe(false)
    expect(isNative('1K', 1264, 848)).toBe(true)
  })

  it('refuses a size the model does not offer, by name, instead of swapping it', async () => {
    gemini('gemini-nano-banana-2.1'); process.env.IMAGE_AI_SIZE = '3K'; stub()
    await expect(generateImage(mockup)).rejects.toThrow(/IMAGE_AI_SIZE="3K"/)
    process.env.IMAGE_AI_SIZE = '512'
    expect(() => requestedImageSize('gemini-nano-banana-2.1')).toThrow(/not a generation size|does not generate/)
  })

  it('costs a call from the tokens Gemini reported', () => {
    const c = costFromUsage('gemini-nano-banana-2.1', '2K', { inputTokens: 6000, outputTokens: 1680, imageTokens: 1680, thinkingTokens: 1500 })
    expect(c.imageTokensFrom).toBe('reported')
    expect(c.imageUsd).toBeCloseTo(0.0504, 4)
    expect(c.inputUsd).toBeCloseTo(0.009, 4)
    expect(c.textUsd).toBeCloseTo(0.01125, 4)
    expect(c.totalUsd).toBeCloseTo(0.07065, 4)
    /* No modality breakdown: the size's own image count is assumed, the rest of the output is text. */
    expect(costFromUsage('gemini-nano-banana-2.1', '1K', { outputTokens: 1300 }).imageTokensFrom).toBe('size table')
  })
})

describe('surfaces, as people say them', () => {
  it('reads the walls people name', () => {
    expect(surfaceOf('back wall')).toBe('Feature wall')
    expect(surfaceOf('left wall')).toBe('Left wall')
    expect(surfaceOf('Right side wall')).toBe('Right wall')
    expect(surfaceOf('bathroom walls')).toBe('Walls')
    expect(surfaceOf('main wall')).toBe('Walls')
    expect(surfaceOf('ceiling')).toBeUndefined()
  })

  it('fills only the gaps the words leave, from the admin Application — never from board order', () => {
    const tiles = [{ name: 'Wall Only', category: 'Wall' }, { name: 'Floor Only', category: 'Floor' }, { name: 'Either', category: 'Wall & floor' }]
    const r = resolvePlacements(['a', 'b', 'c'], {}, {}, 'a nice bathroom', tiles)
    expect(r.defaulted).toEqual([1, 2, 3])
    /* The wall tile goes on the walls though it is FIRST; floor taken, the either-way tile shares the walls. */
    expect(r.placements.map((p) => p.surface)).toEqual(['Walls', 'Floor', 'Feature wall'])
  })

  it('lets the tray choice win over the brief, and maps the brief where the tray is silent', () => {
    const r = resolvePlacements(['a', 'b'], {}, { a: 'Walls' }, 'tile 1 on the floor, tile 2 on the feature wall')
    expect(r.placements.map((p) => p.surface)).toEqual(['Walls', 'Feature wall'])
    expect(r.unassigned).toEqual([])
  })
})

describe('placing tiles from the customer’s own sentence, by name', () => {
  const names = [
    { name: 'Sand Diagonal Ceramic', code: 'TC-002' }, { name: 'Beige Marble Polished', code: 'MS-001' },
    { name: 'Chessboard Marble', code: 'MS-002' }, { name: 'Black Penny Round', code: 'MO-002' },
  ]
  const ids = ['t1', 't2', 't3', 't4']

  it('reads the prompt a customer actually typed', () => {
    const r = resolvePlacements(ids, {}, {}, 'make a 10×15 bathroom using the sand diagonal ceramic as wall tile, black penny round as a highlighter, chessboard marble as a floor tile and use beige marble polished as wall too', names)
    expect(r.unassigned).toEqual([])
    expect(r.conflicts).toEqual([])
    expect(r.placements.map((p) => p.surface)).toEqual(['Left wall', 'Right wall', 'Floor', 'Feature wall'])
  })

  it('finds a tile by a word only it has, and reads a surface said before the name', () => {
    const r = resolvePlacements(ids.slice(0, 3), {}, {}, 'floor in chessboard, walls with the sand diagonal; feature wall: beige marble', names.slice(0, 3))
    expect(r.placements.map((p) => p.surface)).toEqual(['Walls', 'Feature wall', 'Floor'])
  })

  it('lays the tiles named for one surface together — the customer’s combination, not an error', () => {
    const r = resolvePlacements(ids, {}, {}, 'create a 10 × 15 bathroom you sand diagonals ceramic as a wall tile, beige marble polished as a floor tile, black penny round as a highlighter and chessboard marble as a floor tile. The floor use both the combination', names)
    expect(r.conflicts).toEqual([])
    expect(r.placements.map((p) => p.surface)).toEqual(['Walls', 'Floor', 'Floor', 'Feature wall'])
  })

  it('places a tile the sentence never mentions by the admin default', () => {
    const withCat = names.map((n, i) => ({ ...n, category: ['Floor', 'Floor & wall', 'Floor', 'Wall & floor'][i] }))
    const r = resolvePlacements(ids, {}, {}, 'chessboard marble on the floor and sand diagonal on the walls', withCat)
    expect(r.defaulted).toEqual([2, 4])
    /* Three wall tiles: the first named keeps the back and spare walls, the other two take a side each. */
    expect(r.placements.map((p) => p.surface)).toEqual(['Walls', 'Left wall', 'Floor', 'Right wall'])
  })
})
