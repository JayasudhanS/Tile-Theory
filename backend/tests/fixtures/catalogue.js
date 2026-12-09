/*
  THE CATALOGUE — single source of truth (spec §14 rule 1).

  This file is authoritative. The frontend does not keep its own copy: it reads a
  generated snapshot (`npm run sync:catalogue`) for instant, offline-first render
  and refreshes from the API when the backend is reachable. A product's name,
  size and surface are therefore written down exactly once.

  Replace the generators below with real database reads and nothing else in the
  system changes — the API shape is the contract.
*/

export const collections = [
  { id: 'c-terra',  name: 'Terra',  story: 'Warm mineral tones drawn from quarried stone — an earthed, grounding palette for living spaces and hospitality floors.', sizes: ['600x600', '600x1200', '800x800', '1200x1200'] },
  { id: 'c-lumen',  name: 'Lumen',  story: 'Bright, light-reflective surfaces engineered to open up a room. A quiet backdrop that lets furniture and light do the talking.', sizes: ['600x1200', '800x800', '1200x2400'] },
  { id: 'c-basalt', name: 'Basalt', story: 'Deep volcanic greys with a dense, structured face. Built for feature walls and commercial floors that need presence.', sizes: ['600x600', '600x1200', '1200x1200'] },
  { id: 'c-sylva',  name: 'Sylva',  story: 'Wood-look porcelain with the movement of real timber and the durability of stone. Plank formats for warmth underfoot.', sizes: ['200x1200', '300x1500'] },
  { id: 'c-verde',  name: 'Verde',  story: 'Botanical greens from sage to deep forest — a considered accent range for reception walls and wellness interiors.', sizes: ['600x600', '600x1200'] },
  { id: 'c-mica',   name: 'Mica',   story: 'Terrazzo-inspired scatter with fine mineral flecks. Playful yet restrained, at home in kitchens and studios.', sizes: ['600x600', '800x800', '1200x1200'] },

  /*
    LARGE-FORMAT SLAB RANGES.

    A slab is not a separate kind of thing in this schema: it is a product whose
    TYPE is Slab and whose format is large. That is deliberate, and it is why
    A slab needs no table of its own — it has a code, a collection, a
    size and a thickness exactly as a tile does, and every screen that already
    understands a product understands a slab for free.
  */
  { id: 'c-solterit', name: 'Solterit', story: 'Book-matched white marble with warm gold veining, cut in continuous large format. For reception walls and islands where a joint would break the drawing.', sizes: ['1200x1800', '1200x2400', '1600x3200'] },
  { id: 'c-statuario', name: 'Statuario', story: 'Sharp grey veining across a cool white ground. The most graphic of the slab ranges, and the one that carries a whole wall on its own.', sizes: ['1200x2400', '1600x3200'] },
  { id: 'c-calacatta', name: 'Calacatta', story: 'Broad, confident veining in gold and bronze over ivory. Traditionally a stone for a single feature rather than a whole room.', sizes: ['1200x1800', '1200x2400'] },
  { id: 'c-pietra', name: 'Pietra', story: 'Dense charcoal stone with a fine crystalline face. Reads almost black at distance and resolves into texture close up.', sizes: ['1200x1800', '800x2400', '1200x2400'] },
  { id: 'c-onyx', name: 'Onyx', story: 'Translucent layered banding, back-lit in the applications it is best known for. The slab range that behaves like glass.', sizes: ['1200x2400', '1600x3200'] },
]

const PROFILES = {
  'c-terra':  { types: ['Stone'],    colours: ['Beige', 'Grey', 'White'], surfaces: ['Matt', 'Structured'], finishes: ['Natural', 'Honed'],   sizes: ['600x600', '600x1200', '800x800', '1200x1200'], thickness: ['9mm', '12mm'] },
  'c-lumen':  { types: ['Marble'],   colours: ['White', 'Beige'],         surfaces: ['Polished', 'Satin'],  finishes: ['Lappato', 'Natural'], sizes: ['600x1200', '800x800', '1200x2400'], thickness: ['9mm'] },
  'c-basalt': { types: ['Concrete'], colours: ['Grey', 'Black'],          surfaces: ['Matt', 'Structured'], finishes: ['Natural'],            sizes: ['600x600', '600x1200', '1200x1200'], thickness: ['12mm', '20mm'] },
  'c-sylva':  { types: ['Wood'],     colours: ['Beige', 'Grey'],          surfaces: ['Matt', 'Structured'], finishes: ['Natural'],            sizes: ['200x1200', '300x1500'], thickness: ['9mm'] },
  'c-verde':  { types: ['Stone'],    colours: ['Green'],                  surfaces: ['Matt', 'Polished'],   finishes: ['Natural', 'Honed'],   sizes: ['600x600', '600x1200'], thickness: ['9mm'] },
  'c-mica':   { types: ['Terrazzo'], colours: ['White', 'Grey', 'Black'], surfaces: ['Polished', 'Matt'],   finishes: ['Lappato', 'Natural'], sizes: ['600x600', '800x800', '1200x1200'], thickness: ['12mm'] },

  /* Slabs. Thicker, larger, and finished the way stone is. */
  'c-solterit':  { types: ['Slab'], colours: ['White', 'Beige'],  surfaces: ['Glossy', 'Matt'],   finishes: ['Polished', 'Honed'],  sizes: ['1200x1800', '1200x2400', '1600x3200'], thickness: ['15mm', '20mm'] },
  'c-statuario': { types: ['Slab'], colours: ['White', 'Grey'],   surfaces: ['Glossy', 'Satin'],  finishes: ['Polished', 'Lappato'], sizes: ['1200x2400', '1600x3200'], thickness: ['15mm', '12mm'] },
  'c-calacatta': { types: ['Slab'], colours: ['White', 'Beige'],  surfaces: ['Glossy'],           finishes: ['Polished'],           sizes: ['1200x1800', '1200x2400'], thickness: ['15mm', '20mm'] },
  'c-pietra':    { types: ['Slab'], colours: ['Black', 'Grey'],   surfaces: ['Matt', 'Natural'],  finishes: ['Honed', 'Natural'],   sizes: ['1200x1800', '800x2400', '1200x2400'], thickness: ['12mm', '15mm', '20mm'] },
  'c-onyx':      { types: ['Slab'], colours: ['White', 'Green'],  surfaces: ['Glossy', 'Satin'],  finishes: ['Polished'],           sizes: ['1200x2400', '1600x3200'], thickness: ['6mm', '12mm'] },
}

/* Exported because the seeded boards need the SAME deterministic sequence:
   two copies of a PRNG is two chances for the demo catalogue to drift. */
export function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const pick = (arr, r) => arr[Math.floor(r * arr.length)]

/** Panel area in square millimetres, from a "1200x1800" size string. */
const area = (s) => {
  const [w, h] = String(s).split('x').map(Number)
  return (w || 0) * (h || 0)
}

const NAMES = ['Cava', 'Riva', 'Sabbia', 'Nero', 'Onda', 'Pietra', 'Argilla', 'Bosco', 'Salina', 'Corte', 'Vela', 'Fumo', 'Calce', 'Duna', 'Roccia', 'Miele', 'Bruma', 'Ferro', 'Lino', 'Muschio']

/* Stone names, for the slab ranges. A slab is sold on the name of the stone. */
const SLAB_NAMES = ['Bianco', 'Supremo', 'Oro', 'Grigio', 'Venato', 'Puro', 'Fumé', 'Imperiale', 'Notte', 'Perla', 'Antico', 'Reale', 'Luce', 'Ombra', 'Sereno', 'Vena']

/*
  Which ranges are slabs.

  Slabs are coded PS-nn across the WHOLE slab catalogue rather than per
  collection, because the code is how a salesperson refers to a panel out loud
  — "bring up PS-14" — so it has to be short and unique on its own.
*/
const SLAB_COLLECTIONS = new Set(['c-solterit', 'c-statuario', 'c-calacatta', 'c-pietra', 'c-onyx'])

function buildProducts() {
  const out = []
  const rand = mulberry32(42)
  let n = 1
  let slabNo = 1
  for (const col of collections) {
    const p = PROFILES[col.id]
    const slab = SLAB_COLLECTIONS.has(col.id)
    const count = slab ? 18 + Math.floor(rand() * 10) : 14 + Math.floor(rand() * 12)
    const pool = slab ? SLAB_NAMES : NAMES
    const nameSeed = Math.floor(rand() * pool.length)
    for (let i = 0; i < count; i++) {
      const colour = pick(p.colours, rand())
      const surface = pick(p.surfaces, rand())
      const size = pick(p.sizes, rand())
      const baseName = pool[(nameSeed + i) % pool.length]
      const thickness = pick(p.thickness, rand())
      out.push({
        id: `p-${n}`,
        /* A slab is "Solterit Bianco" — the range then the stone. A tile is
           "Salina White" — the pattern then the colour. */
        name: slab ? `${col.name} ${baseName}` : `${baseName} ${colour}`,
        code: slab ? `PS-${String(slabNo).padStart(2, '0')}` : `${col.name.slice(0, 2).toUpperCase()}-${String(n).padStart(3, '0')}`,
        collectionId: col.id,
        type: pick(p.types, rand()),
        surface,
        finish: pick(p.finishes, rand()),
        colour,
        size,
        thickness,
        description: slab
          ? `${col.name} ${baseName} in a ${surface.toLowerCase()} ${thickness} slab. Supplied at ${size.replace('x', ' × ')} mm for continuous surfaces where a joint would break the drawing.`
          : `${col.name} ${colour.toLowerCase()} in a ${surface.toLowerCase()} face. A ${size.replace('x', ' × ')} format suited to floors and feature walls, part of the ${col.name} range.`,
        /*
          Price. Slabs are quoted per PANEL because that is the unit a customer
          buys; tiles are quoted per square foot. Both are whole rupees — see
          the schema note on why this is a number and not a string.

          The figure is derived from area and thickness so it moves the way a
          real price list does: a 1600×3200 20mm slab costs more than a
          1200×1800 12mm one. It is demo data and a real import replaces it.
        */
        price: slab
          ? Math.round((area(size) / 1e6) * (thickness === '20mm' ? 1150 : thickness === '15mm' ? 890 : thickness === '12mm' ? 720 : 540) / 10) * 10
          : Math.round(45 + rand() * 85),
        priceUnit: slab ? 'panel' : 'sqft',
        variantGroup: `${col.id}-${baseName}`,
        status: 'published',
      })
      n++
      if (slab) slabNo++
    }
  }
  return out
}

export const products = buildProducts()

/*
  iSHELF library (spec §8, diagram §8).
  Catalogues are generated as real PDFs from the catalogue data itself, so every
  brochure the owner shows is accurate by construction — there is no separate
  document that can drift from the product record.

  Videos point at files dropped into backend/assets/videos/. Until real footage is
  supplied the player reports the asset as pending rather than showing a broken
  control (spec §29 — clearly marked where assets are missing).
*/
export const catalogues = [
  ...collections.map((c) => ({
    id: `cat-${c.id}`,
    title: `${c.name} — Collection Catalogue`,
    kind: 'collection',
    collectionId: c.id,
    productIds: products.filter((p) => p.collectionId === c.id).map((p) => p.id),
  })),
  {
    id: 'cat-full',
    title: 'Tile Theory — Full Range',
    kind: 'full',
    collectionId: null,
    productIds: products.map((p) => p.id),
  },
]

export const videos = [
  { id: 'v-terra',  title: 'Terra — Laying a warm stone floor', durationLabel: '2:40', file: 'terra.mp4',  collectionId: 'c-terra',  productIds: products.filter(p => p.collectionId === 'c-terra').slice(0, 6).map(p => p.id) },
  { id: 'v-lumen',  title: 'Lumen — Light and large format',    durationLabel: '3:15', file: 'lumen.mp4',  collectionId: 'c-lumen',  productIds: products.filter(p => p.collectionId === 'c-lumen').slice(0, 6).map(p => p.id) },
  { id: 'v-basalt', title: 'Basalt — Feature walls in practice', durationLabel: '1:58', file: 'basalt.mp4', collectionId: 'c-basalt', productIds: products.filter(p => p.collectionId === 'c-basalt').slice(0, 6).map(p => p.id) },
  { id: 'v-mica',   title: 'Mica — Terrazzo in the kitchen',     durationLabel: '2:12', file: 'mica.mp4',   collectionId: 'c-mica',   productIds: products.filter(p => p.collectionId === 'c-mica').slice(0, 6).map(p => p.id) },
]

/* Lookups used by the API and the PDF/landing-page renderers. */
export const getProduct = (id) => products.find((p) => p.id === id)
export const getCollection = (id) => collections.find((c) => c.id === id)
export const getCatalogue = (id) => catalogues.find((c) => c.id === id)
export const getVideo = (id) => videos.find((v) => v.id === id)
export const productsInCollection = (id) => products.filter((p) => p.collectionId === id)

/* Which catalogues / videos feature a given product — powers the PDF and Video
   doors on the Product Information Panel action bar (diagram §5). */
export const cataloguesForProduct = (productId) =>
  catalogues.filter((c) => c.productIds.includes(productId))
export const videosForProduct = (productId) =>
  videos.filter((v) => v.productIds.includes(productId))
