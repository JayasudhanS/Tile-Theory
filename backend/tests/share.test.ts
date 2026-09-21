import { describe, it, expect } from 'vitest'
import { shareSectionSchema, shareInputSchema } from '../src/share/sections.js'

/*
  Share bundles are validated at CREATE time, not at render time.

  This distinction is the whole point of the schema. A malformed section used to
  be accepted happily and only explode later, inside PDF generation — which
  meant the failure surfaced on the CLIENT'S PHONE, after the client had already
  scanned the QR code and the owner had moved on. Rejecting at creation keeps the
  failure in front of the person who can still fix it.
*/

describe('share section validation', () => {
  it('accepts each of the five section kinds', () => {
    const valid = [
      { kind: 'product', productId: 'p-1' },
      { kind: 'collection', collectionId: 'c-1' },
      { kind: 'catalogue', catalogueId: 'cat-1' },
      { kind: 'room', roomId: 'r-1' },
      { kind: 'design', design: { kind: 'moodboard', name: 'Board', items: [] } },
    ]
    for (const section of valid) {
      expect(shareSectionSchema.safeParse(section).success).toBe(true)
    }
  })

  it('drops the surface assignments an older iPad still sends with a mockup', () => {
    const parsed = shareSectionSchema.parse({ kind: 'room', roomId: 'r-1', assignments: { 's-floor': 'p-1' } })
    expect(parsed).toEqual({ kind: 'room', roomId: 'r-1' })
  })

  it('rejects an unknown kind rather than passing it to the renderer', () => {
    expect(shareSectionSchema.safeParse({ kind: 'wishlist', productId: 'p-1' }).success).toBe(false)
    /* iMerchandise was removed; a panel section from an old share is now
       an unknown kind and is refused rather than rendered as a blank. */
    expect(shareSectionSchema.safeParse({ kind: 'panel', panelId: 'pan-1' }).success).toBe(false)
  })

  it('rejects a section missing its id — the original 500-at-PDF-time bug', () => {
    expect(shareSectionSchema.safeParse({ kind: 'product' }).success).toBe(false)
    expect(shareSectionSchema.safeParse({ kind: 'collection' }).success).toBe(false)
  })

  it('requires design.items — an absent list is not an empty one', () => {
    // A design with no items key means the caller lost the composition; a
    // design with [] means the owner genuinely cleared the board.
    expect(shareSectionSchema.safeParse({ kind: 'design', design: { kind: 'moodboard' } }).success).toBe(false)
    expect(shareSectionSchema.safeParse({ kind: 'design', design: { kind: 'moodboard', items: [] } }).success).toBe(true)
  })

  it('rejects a wrong-typed id', () => {
    expect(shareSectionSchema.safeParse({ kind: 'product', productId: 42 }).success).toBe(false)
    expect(shareSectionSchema.safeParse({ kind: 'product', productId: null }).success).toBe(false)
  })
})

describe('share bundle validation', () => {
  const one = { kind: 'product' as const, productId: 'p-1' }

  it('accepts a minimal bundle', () => {
    expect(shareInputSchema.safeParse({ sections: [one] }).success).toBe(true)
  })

  it('refuses an empty share — there must be something to give the client', () => {
    const result = shareInputSchema.safeParse({ sections: [] })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(JSON.stringify(result.error.issues)).toContain('nothing selected to share')
    }
  })

  it('caps the number of sections', () => {
    const tooMany = Array.from({ length: 51 }, () => one)
    expect(shareInputSchema.safeParse({ sections: tooMany }).success).toBe(false)
  })

  it('caps free-text fields so a bundle cannot carry an essay', () => {
    expect(shareInputSchema.safeParse({
      sections: [one],
      clientName: 'x'.repeat(121),
    }).success).toBe(false)
  })

  it('rejects a non-date expiry', () => {
    expect(shareInputSchema.safeParse({ sections: [one], expiresAt: 'next tuesday' }).success).toBe(false)
    expect(shareInputSchema.safeParse({ sections: [one], expiresAt: null }).success).toBe(true)
  })

  it('strips nothing it should keep', () => {
    const parsed = shareInputSchema.parse({
      sections: [one],
      title: 'Kitchen options',
      clientName: 'A. Client',
    })
    expect(parsed.title).toBe('Kitchen options')
    expect(parsed.clientName).toBe('A. Client')
  })
})
