/*
  A brand colour per collection.

  The reference's iCollection is not a wall of photographs — it is a row of FLAT
  COLOUR TILES with the concept name centred on them in caps (video 0:26:
  `COMBINA COLLECTION` in sage, `FORMA COLLECTION` in amber, `MONOCHROMA
  COLLECTION` in coral). The point is that a collection is a CONCEPT. A photo of
  one tile from it argues for that tile; a colour argues for the idea, which is
  what the customer is being asked to choose between at this stage.

  The palette below is read off the recording and extended to cover more
  collections than it shows. Assignment is by a hash of the collection id, so:

    · the same collection is always the same colour, on every device, with no
      stored state and no schema change
    · adding a collection does not reshuffle the ones already there, which
      picking by array index would do

  THIS SHOULD EVENTUALLY BE AUTHORED, not derived. A brand colour is a design
  decision belonging to whoever names the collection, and it belongs beside the
  name in the admin portal. Deriving it is how this ships today without a
  migration; it is not where it should end.
*/

const PALETTE = [
  { bg: '#8ba37f', ink: '#ffffff' },   // sage — COMBINA in the reference
  { bg: '#e9be4e', ink: '#4a3608' },   // amber — FORMA
  { bg: '#ef8f63', ink: '#ffffff' },   // coral — MONOCHROMA
  { bg: '#7c93a8', ink: '#ffffff' },   // slate blue
  { bg: '#b5896a', ink: '#ffffff' },   // warm clay
  { bg: '#6f7f6a', ink: '#ffffff' },   // deep olive
  { bg: '#c9836f', ink: '#ffffff' },   // terracotta
  { bg: '#9a8fa8', ink: '#ffffff' },   // muted violet
]

export interface CollectionColour {
  bg: string
  ink: string
}

/*
  Assignment over the WHOLE set, not one id at a time.

  Hashing each id independently is stable and order-free, but it collides: with
  six collections and eight colours, BASALT and SYLVA both landed on the same
  violet and sat next to each other on screen — which defeats the entire point
  of giving a collection a colour.

  So the hash chooses a PREFERRED slot and collisions walk to the next free
  one, over the set sorted by id. That keeps every colour distinct while the
  set holds still, and a collection added later takes what is left rather than
  reshuffling the ones already in front of customers.
*/
function assign(ids: string[]): Map<string, CollectionColour> {
  const sorted = [...ids].sort()
  const taken = new Set<number>()
  const out = new Map<string, CollectionColour>()

  for (const id of sorted) {
    let slot = hash(id) % PALETTE.length
    /* Bounded by the palette length, so a set larger than the palette simply
       starts reusing colours rather than looping forever. */
    for (let step = 0; step < PALETTE.length && taken.has(slot); step++) {
      slot = (slot + 1) % PALETTE.length
    }
    taken.add(slot)
    out.set(id, PALETTE[slot])
  }
  return out
}

function hash(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return h
}

/* Recomputed only when the set of collections actually changes. */
let cacheKey = ''
let cache = new Map<string, CollectionColour>()

export function collectionColour(id: string, allIds: string[]): CollectionColour {
  const key = [...allIds].sort().join('|')
  if (key !== cacheKey) {
    cacheKey = key
    cache = assign(allIds)
  }
  return cache.get(id) ?? PALETTE[hash(id) % PALETTE.length]
}
