import { describe, it, expect, afterEach } from 'vitest'
import { panoramaCost } from '../src/showroom/studioRooms.js'

/*
  A 360° costs what a mockup costs unless .env says otherwise: no size or
  quality of its own (so IMAGE_AI_MEGAPIXELS / IMAGE_AI_QUALITY apply) and no
  second seam-repair request.
*/

const KEYS = ['IMAGE_AI_MEGAPIXELS_SHOWROOM', 'IMAGE_AI_QUALITY_SHOWROOM', 'SHOWROOM_SEAM_REPAIR'] as const
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

describe('what a 360° costs', () => {
  it('is drawn like a mockup, in one request, by default', () => {
    for (const k of KEYS) delete process.env[k]
    expect(panoramaCost()).toEqual({ megapixels: undefined, quality: undefined, seamRepair: false })
  })

  it('takes a bigger size, a higher quality and the seam repair only when asked', () => {
    process.env.IMAGE_AI_MEGAPIXELS_SHOWROOM = '7.37'
    process.env.IMAGE_AI_QUALITY_SHOWROOM = 'High'
    process.env.SHOWROOM_SEAM_REPAIR = '1'
    expect(panoramaCost()).toEqual({ megapixels: 7.37, quality: 'high', seamRepair: true })
  })

  it('ignores a size that is not a number', () => {
    process.env.IMAGE_AI_MEGAPIXELS_SHOWROOM = 'big'
    expect(panoramaCost().megapixels).toBeUndefined()
  })
})
