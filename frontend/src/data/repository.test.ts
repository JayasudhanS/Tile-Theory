import { describe, it, expect, vi, afterEach } from 'vitest'

/*
  AN EMPTY CATALOGUE IS A REAL ANSWER.

  A new showroom has collections before it has a single tile — a tile cannot
  be added without one. The refresh used to throw away any answer with no
  products, so the first collections never appeared, in the admin list or in
  the tile form, and no tile could ever be added.
*/

vi.mock('./apiClient', () => ({ getToken: () => 'test-token' }))

afterEach(() => { vi.unstubAllGlobals() })

describe('refreshCatalogue', () => {
  it('takes the collections from a catalogue that has no tiles yet', async () => {
    const { refreshCatalogue, repository } = await import('./repository')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      products: [],
      collections: [{ id: 'c-new', name: 'First collection', story: '', sizes: [] }],
      catalogues: [], videos: [], rooms: [], moodboards: [],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })))

    expect(await refreshCatalogue()).toBe(true)
    expect(repository.allCollections().map((c) => c.id)).toEqual(['c-new'])
  })

  it('keeps what it has when the answer is not a catalogue', async () => {
    const { refreshCatalogue } = await import('./repository')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'x' }), { status: 200 })))
    expect(await refreshCatalogue()).toBe(false)
  })
})
