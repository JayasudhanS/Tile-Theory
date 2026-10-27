import { products, collections, mulberry32 } from './catalogue.js'

/*
  The boards Tile Theory ships with.

  This file also held the iMerchandise panel concepts until that module was
  removed; the seeded moodboards are what is left, and Decode Corner is the
  one thing that reads them.
*/

/*
  SEEDED MOODBOARDS (spec §16, diagram §10).

  Browse needs boards to compare three-up on day one; the owner's own boards are
  saved on the device and join these. Each board is a curated presentation: a
  main material, a supporting material, a decorative piece, colour accents and a
  label (spec §10b).
*/

const BOARD_NAMES = [
  'Lobby — Warm Neutral', 'Kitchen — Light & Grain', 'Reception — Deep Contrast',
  'Residential — Soft Stone', 'Hospitality — Green Accent', 'Retail — Pale Terrazzo',
]

function buildMoodboards() {
  const rand = mulberry32(90210)
  return BOARD_NAMES.map((name, i) => {
    const primary = collections[i % collections.length]
    const accent = collections[(i + 3) % collections.length]
    const pPool = products.filter((p) => p.collectionId === primary.id)
    const aPool = products.filter((p) => p.collectionId === accent.id)

    const main = pPool[Math.floor(rand() * pPool.length)]
    const secondary = pPool[Math.floor(rand() * pPool.length)]
    const deco = aPool[Math.floor(rand() * aPool.length)]

    return {
      id: `mb-${i + 1}`,
      name,
      seeded: true,
      createdAt: null,
      items: [
        { id: `mi-${i}-0`, kind: 'material', productId: main.id,      x: 0.05, y: 0.08, w: 0.52, h: 0.58, rot: 0, z: 0, role: 'main' },
        { id: `mi-${i}-1`, kind: 'material', productId: secondary.id, x: 0.61, y: 0.08, w: 0.32, h: 0.28, rot: 0, z: 1, role: 'secondary' },
        { id: `mi-${i}-2`, kind: 'material', productId: deco.id,      x: 0.61, y: 0.39, w: 0.32, h: 0.27, rot: 0, z: 2, role: 'decorative' },
        { id: `mi-${i}-3`, kind: 'swatch',   colour: swatchFor(main),      x: 0.05, y: 0.72, w: 0.15, h: 0.18, rot: 0, z: 3 },
        { id: `mi-${i}-4`, kind: 'swatch',   colour: swatchFor(deco),      x: 0.22, y: 0.72, w: 0.15, h: 0.18, rot: 0, z: 4 },
        { id: `mi-${i}-5`, kind: 'text',     text: name.split('—')[0].trim().toUpperCase(), x: 0.41, y: 0.74, w: 0.52, h: 0.10, rot: 0, z: 5 },
      ],
    }
  })
}

const SWATCHES = {
  Beige: '#d9c8a8', Grey: '#9d9993', White: '#efece5', Black: '#2b2824', Green: '#6f8467',
}
const swatchFor = (p) => SWATCHES[p?.colour] ?? '#c9c2b6'

export const seededMoodboards = buildMoodboards()
export const getMoodboard = (id) => seededMoodboards.find((b) => b.id === id)
