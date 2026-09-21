import { getFullCatalogue } from './catalogue.js'
import type { ApiProduct, ApiCollection, ApiCatalogue, ApiVideo, ApiRoom, ApiDesign } from './catalogue.js'

/*
  An in-memory view of the catalogue.

  Two reasons this exists rather than querying per lookup:

  1. It is right for the workload. The catalogue is small and read constantly —
     every PDF page, every card on the client's phone — while writes happen a
     few times a day from the admin area. Holding it in memory turns thousands
     of row lookups per PDF into map hits.

  2. The PDF and landing-page renderers are synchronous. Threading async
     database calls through several hundred lines of layout code would buy
     nothing; a hydrated snapshot lets them stay simple.

  Any write MUST call refresh(), or the showroom keeps serving the old
  catalogue. That is the one rule this module asks of its callers.
*/

interface Snapshot {
  loadedAt: number
  products: Map<string, ApiProduct>
  productList: ApiProduct[]
  collections: Map<string, ApiCollection>
  catalogues: Map<string, ApiCatalogue>
  videos: Map<string, ApiVideo>
  rooms: Map<string, ApiRoom>
  designs: Map<string, ApiDesign>
  byCollection: Map<string, ApiProduct[]>
  raw: Awaited<ReturnType<typeof getFullCatalogue>>
}

let snapshot: Snapshot | null = null
let loading: Promise<Snapshot> | null = null

async function build(): Promise<Snapshot> {
  const raw = await getFullCatalogue()

  const byCollection = new Map<string, ApiProduct[]>()
  for (const p of raw.products) {
    const list = byCollection.get(p.collectionId)
    if (list) list.push(p)
    else byCollection.set(p.collectionId, [p])
  }

  return {
    loadedAt: Date.now(),
    raw,
    productList: raw.products,
    products: new Map(raw.products.map((p) => [p.id, p])),
    collections: new Map(raw.collections.map((c) => [c.id, c])),
    catalogues: new Map(raw.catalogues.map((c) => [c.id, c])),
    videos: new Map(raw.videos.map((v) => [v.id, v])),
    rooms: new Map(raw.rooms.map((r) => [r.id, r])),
    designs: new Map(raw.moodboards.map((d) => [d.id, d])),
    byCollection,
  }
}

/** Must be awaited once at boot, before the port opens. */
export async function warm(): Promise<void> {
  if (snapshot) return
  loading ??= build()
  try {
    snapshot = await loading
  } finally {
    loading = null
  }
}

/*
  Reload after a write.

  There is deliberately no "invalidate" that empties the cache: clearing it would
  leave every in-flight request throwing until the next load finished. The new
  snapshot is built first and swapped in only once it is ready, so readers move
  straight from the old catalogue to the new one and never see a gap.

  A failed rebuild keeps the previous snapshot rather than taking the showroom
  down — stale data beats no data mid-conversation.
*/
export async function refresh(): Promise<void> {
  try {
    snapshot = await build()
  } catch (err) {
    console.error('[cache] refresh failed, keeping previous catalogue:', err)
    if (!snapshot) throw err
  }
}

function current(): Snapshot {
  if (!snapshot) {
    throw new Error('Catalogue cache used before warm() — call warm() during boot.')
  }
  return snapshot
}

/* ---- the synchronous lookups the renderers and API use ---- */

export const catalogueSnapshot = () => current().raw
export const allProducts = (): ApiProduct[] => current().productList

export const getProduct = (id: string): ApiProduct | undefined => current().products.get(id)
export const getCollection = (id: string): ApiCollection | undefined => current().collections.get(id)
export const getCatalogue = (id: string): ApiCatalogue | undefined => current().catalogues.get(id)
export const getVideo = (id: string): ApiVideo | undefined => current().videos.get(id)
export const getRoom = (id: string): ApiRoom | undefined => current().rooms.get(id)
export const getDesign = (id: string): ApiDesign | undefined => current().designs.get(id)

export const productsInCollection = (collectionId: string): ApiProduct[] =>
  current().byCollection.get(collectionId) ?? []

export const cataloguesForProduct = (productId: string): ApiCatalogue[] =>
  current().raw.catalogues.filter((c) => c.productIds.includes(productId))

export const videosForProduct = (productId: string): ApiVideo[] =>
  current().raw.videos.filter((v) => v.productIds.includes(productId))

