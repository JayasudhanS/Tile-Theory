import sharp from 'sharp'
import { storage } from '../storage/index.js'
import { tileFaceSvg } from '../render/tileFace.js'
import { findRepeat, laidSwatch, loadFace, renderStage, sizeOf, type LaidTile } from './tileStage.js'
import type { ApiProduct } from '../repo/catalogue.js'
import type { GenerateRequest, ReferenceImage } from './imageGen.js'

/*
  TURNING A BOARD INTO A REQUEST — which tile goes where, and what to say.

  ── WHERE EACH TILE GOES ───────────────────────────────────────────────────

  By order on the board: the first tile is the floor, the second the walls,
  the third a feature wall, the rest accents. "Swap tiles" in the app rotates
  that order and asks again, which is how a salesperson tries "what if the
  grey went on the floor instead". The placement travels back with the picture
  so the screen can say which tile it put where.

  ── WHAT THE MODEL IS GIVEN ────────────────────────────────────────────────

  FIRST, the room itself: either the client's own photograph (Try IVA Custom),
  or — for a room the AI is to invent — the TILE LAYOUT drawn here
  (ai/tileStage.ts): the room in perspective with every surface already laid
  from the real tile image at its exact size. Either way the prompt says to
  keep it and build the photograph on it.

  THEN, per tile, a swatch: a 2.4 m patch of it laid at true scale, named in
  the prompt by position, with its real size and finish.
*/

export const SURFACES = ['Floor', 'Walls', 'Feature wall', 'Accents'] as const

/*
  `size` is the format the tile is laid in FOR THIS ROOM, in mm, "800x800".
  Usually the catalogue's own — but the owner can set another on the board
  (a 1200 × 600 plank laid as 600 × 1200, or cropped to a feature panel), and
  the picture has to show what they set, not what the catalogue says.
*/
export interface Placement { surface: string; productId: string; size?: string }

/** "800 x 800", "800×800" → "800x800"; null for anything that is not a tile size. */
export function cleanSize(raw: unknown): string | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*$/i.exec(String(raw ?? ''))
  if (!m) return null
  const w = Math.round(Number(m[1]))
  const h = Math.round(Number(m[2]))
  /* Smaller than a mosaic chip or larger than a slab is a typo, not a tile. */
  if (w < 20 || h < 20 || w > 6000 || h > 6000) return null
  return `${w}x${h}`
}

export function placementsFor(productIds: string[], sizes: Record<string, unknown> = {}): Placement[] {
  return productIds.map((productId, i) => {
    const size = cleanSize(sizes[productId])
    return {
      surface: SURFACES[Math.min(i, SURFACES.length - 1)] ?? 'Accents',
      productId,
      ...(size ? { size } : {}),
    }
  })
}

const SURFACE_WORDS: Record<string, string> = {
  Floor: 'the floor, across the whole visible floor area',
  Walls: 'the main walls',
  'Feature wall': 'exactly one feature wall — the one behind the focal point (a TV unit, bed, vanity or counter)',
  Accents: 'small accent areas only: a splashback, a niche, a counter front or a step riser',
}

const mm = (size: string) => size.replace(/x/i, ' × ') + ' mm'

/*
  HOW BIG THE TILE READS IN THE ROOM — as COUNTS.

  A model told "600 x 600 mm" draws whatever size of square looks pleasant, and
  a generated floor of 600 mm tiles comes back with joints a metre apart. An
  adjective does not fix that ("large", "standard"); a number to check the
  picture against does. Walls and ceilings in the picture have a height a
  model already understands — about 2.7 m — and a wall about 3.5 m wide, so the
  tile is stated as how many of it fit across that wall and from floor to
  ceiling. The model can count the rows it is drawing; it cannot see
  millimetres.

  The counts use the tile as laid on a wall (width across, height up). Laid
  the other way round on a floor, they swap — which the prompt says.
*/
const WALL_W = 3500
const WALL_H = 2700

function count(v: number): string {
  if (v >= 10) return String(Math.round(v))
  const r = Math.round(v * 10) / 10
  return Number.isInteger(r) ? String(r) : r.toFixed(1)
}

function scaleNote(size: string): string {
  const [w, h] = size.toLowerCase().split('x').map((n) => parseFloat(n))
  if (!w || !h) return ''
  const long = Math.max(w, h)
  const kind = long >= 2400 ? 'a very large slab'
    : long >= 1200 ? 'a large-format plank or slab'
    : long >= 800 ? 'a large tile'
    : long >= 600 ? 'a standard large tile'
    : long >= 400 ? 'a small-format tile'
    : long >= 150 ? 'a small decorative tile'
    : 'a mosaic-scale tile, set in sheets with very fine joints'
  const across = WALL_W / w
  const up = WALL_H / h
  return `${kind} — on a 3.5 m wall about ${count(across)} fit across and about ${count(up)} from floor to a 2.7 m ceiling` +
    ` (swap those two when it is laid the other way round). Each tile is ${w}×${h} mm between joints — draw exactly that many, no more and no fewer`
}

/*
  THE BRIEF SENT TO THE MODEL.

  Written so that the two things that actually go wrong are hard to get wrong:

    1. THE WRONG MATERIAL. A model will happily "improve" a tile into a nicer
       marble. Every tile is named, described and pinned to its reference
       image, and the instruction not to substitute is given once, plainly,
       rather than buried in adjectives.

    2. THE WRONG SURFACE. Naming tiles only as "Image 2" is fragile — the
       ordering of reference images is a hint to these models, not a contract.
       Each tile is therefore identified BOTH by its position in the list and
       by its name, so either channel alone is enough to get it right.

  The client's own words go near the top, where they carry the most weight,
  and again at the end as the thing to satisfy — everything between is
  constraint.
*/
export function buildPrompt(opts: {
  description: string
  placed: { surface: string; product: ApiProduct; size?: string }[]
  hasRoom: boolean
  /** Reference image 1 is the tile layout drawn by tileStage (no room photo). */
  stage?: boolean
  /** Which tiles had no photograph, so the brief does not oversell a drawing. */
  drawnTiles?: string[]
  /** Which tiles were photographed already laid — their shapes and joints are in the picture. */
  laidTiles?: string[]
}): string {
  const offset = opts.hasRoom || opts.stage ? 2 : 1
  const drawn = new Set(opts.drawnTiles ?? [])
  const laid = new Set(opts.laidTiles ?? [])

  const tiles = opts.placed.map(({ surface, product, size: chosen }, i) => {
    /* The size chosen for this room wins over the catalogue's own. */
    const size = chosen ?? product.size
    const facts = [product.type, `${product.finish} finish`, product.colour, mm(size)]
      .filter(Boolean).join(', ')
    const scale = scaleNote(size)
    /*
      A drawn face is copied as drawn — not "kept plain". Telling the model to
      tone it down is what made tiles lose the texture clients could see on
      the tile card.
    */
    const fidelity = drawn.has(product.id)
      ? 'This tile has no photograph yet: its reference is the face the app draws from its colour and finish. Match that colour, finish and surface exactly as drawn, and add no veining, spots or pattern the reference does not show.'
      : laid.has(product.id)
      ? 'Its reference is a photograph of this tile ALREADY LAID: the shapes, joint lines and layout in it ARE the tile and how it is laid (it may be hexagons, diamonds, a printed motif or squares in a pattern). Reproduce that exact tile shape, laying pattern, motif, colours and joints at the scale shown — never re-lay it as plain squares and never put a second grid over it.'
      : 'Reproduce its colour, veining, pattern, texture and sheen exactly as the reference shows them — every spot, chip and vein at the size and spacing shown, tile after tile.'
    return [
      drawn.has(product.id)
        ? `${i + 1}. "${product.name}" — reference image ${i + offset}, a ${swatchMetres(size)} patch of it laid at true scale.`
        : `${i + 1}. "${product.name}" — reference image ${i + offset}: on the left, a ${swatchMetres(size, CLOSEUP_SHARE)} patch of it laid at true scale; ` +
          'on the right, a close-up of its real surface at full resolution — the grain, veining and texture to copy.',
      `   What it is: ${facts}.`,
      `   Lay it on: ${SURFACE_WORDS[surface] ?? surface.toLowerCase()}.`,
      scale ? `   Scale: ${scale}.` : '',
      `   ${fidelity}`,
    ].filter(Boolean).join('\n')
  })

  const brief = opts.description.trim() || 'a calm, contemporary room'

  const scene = opts.stage
    ? [
        'REFERENCE IMAGE 1 IS THE TILE LAYOUT OF THIS ROOM, drawn to exact scale from the real tiles: the camera,',
        'the room\'s shape, and every tiled surface — the size of each tile, how many there are, every joint line,',
        'and the colour, pattern, spots and veining on each tile — are already correct. KEEP THEM EXACTLY.',
        'Turn it into a finished photograph: add furniture, a window with daylight, lighting, skirting, doors and',
        'styling, and give the tiles photorealistic light, shadow and reflection for their finish. Do not move,',
        'resize, re-grid, re-pattern, recolour or redraw a single tile or joint, and do not change the camera.',
        'Furniture may stand on the floor and in front of the walls, but most of every tiled surface stays in view.',
        '',
        'Finish it to the standard of a premium architectural visualisation in a high-end tile showroom',
        'catalogue: layered warm lighting (daylight plus concealed strip lights and one or two quiet fittings)',
        'and real styling — textiles, a plant, timber or brass accents — kept uncluttered: the tiles are the subject.',
      ]
    : opts.hasRoom
    ? [
        'REFERENCE IMAGE 1 IS THE CLIENT\'S OWN ROOM. This is a retiling of that exact room, not a new one.',
        'Keep its architecture, walls, windows, doors, ceiling height, furniture layout, camera position,',
        'lens, perspective and daylight exactly as they are. Do not move a wall, change the viewpoint, or',
        'restage the room. If it is unfinished or mid-construction, finish it into a completed, furnished',
        'interior that suits the brief — while keeping every structural line and the camera where they are.',
      ]
    : [
        'Create a new photorealistic interior photograph that suits the brief: a real room, shot on a',
        'full-frame camera at standing eye level, with natural daylight and honest shadows.',
        '',
        'Finish it to the standard of a premium architectural visualisation in a high-end tile showroom',
        'catalogue: a considered wide composition, layered warm lighting (daylight plus concealed strip',
        'lights and one or two quiet fittings), and real styling — fittings, textiles, a plant, timber or',
        'brass accents. Keep it uncluttered: the tiles are the subject and the styling only supports them.',
      ]

  return [
    'You are producing a tile visualisation for a tile showroom. A salesperson will show this to a client',
    'as an honest picture of what these specific tiles look like in a real room.',
    '',
    `THE CLIENT'S BRIEF: ${brief}`,
    '',
    'THE ROOM',
    ...scene,
    '',
    `THE TILES — ${opts.placed.length} of them, each with its own reference image, in this order:`,
    ...tiles,
    '',
    'RULES THAT MATTER MORE THAN STYLE',
    '- Use ONLY the tiles above. Never substitute, recolour, restyle or "improve" a tile, and never invent',
    '  an extra tile design that is not in the list.',
    '- Every tiled surface must be plainly visible and well lit. Do not hide the floor under a large rug or',
    '  bury a feature wall behind furniture — the tiles are the subject of the photograph.',
    '- Compose the picture around its hero: the feature wall when there is one, otherwise the floor. Frame the',
    '  shot so the hero and the main floor area are both in view, at the angle that shows each at its best.',
    ...(opts.stage
      ? [
          '- The tile layout in reference image 1 IS the scale: keep its grid and joint lines exactly where they are.',
        ]
      : [
          '- Lay each tile at the real-world scale given above, in straight courses aligned to the room, with fine,',
          '  even grout lines in a grout colour that suits the tile. Match the grid in each tile\'s swatch.',
        ]),
    '- Keep reflections, sheen and wear physically plausible for the stated finish: a matt tile does not',
    '  mirror the window, and a polished one does.',
    '- No text, no lettering, no logos, no watermarks, no signage, no people and no pets anywhere in the image.',
    '',
    `Photograph the finished result: ${brief}`,
  ].join('\n')
}

/* How much of the tile a swatch shows — the same rule as laidSwatch; less wide when a close-up shares the picture. */
function swatchMetres(size: string, closeUpShare = 0): string {
  const s = sizeOf(size)
  const patch = s ? Math.max(2400, 2 * Math.max(s[0], s[1])) / 1000 : 2.4
  const wide = Math.round(patch * (1 - closeUpShare) * 10) / 10
  return `${wide} m × ${patch} m`
}

/* ------------------------------------------------------------- references */

/*
  A TILE'S REFERENCE IMAGE — the sharpest honest picture of its FACE.

  In order of preference:

    texture  the seamless surface. This is what a floor actually looks like
             once laid, and it is the reference a model can tile across a
             plane without inventing anything.
    photo    the tile's own photograph, which may be styled or cropped for a
             catalogue but is still the real material.
    drawn    the face the app draws for a tile nobody has photographed. It has
             the right colour family and finish and nothing else — so the
             prompt says so rather than demanding the model copy veining that
             was never real.

  'full' (1600px), NOT 'card'. The card variant is 640px, and handing a model a
  640px JPEG blown up to 1024 asks it to invent exactly the veining we are
  trying to reproduce. withoutEnlargement keeps a small source small rather
  than faking detail.
*/
const FACE_PX = 1024

/** The tile's face image, and whether it is only the app's drawing of one. */
export async function tileFace(product: ApiProduct): Promise<{ image: Buffer; drawn: boolean }> {
  const candidates = [
    product.textureKey && `${product.textureKey}/full.webp`,
    product.imageKey && `${product.imageKey}/full.webp`,
    product.imageKey && `${product.imageKey}/card.webp`,
  ].filter((k): k is string => Boolean(k))

  for (const key of candidates) {
    const source = await storage.get(key)
    if (source) return { image: source, drawn: false }
  }
  return { image: Buffer.from(tileFaceSvg(product, FACE_PX)), drawn: true }
}

/*
  The tile as laid in this room: its face, at the size chosen on the board.

  A photograph of the tile ALREADY LAID (see findRepeat) is not one tile: it
  is cut to a whole number of repeats — so it continues seamlessly into its
  own copy — and laid at the size that many tiles cover, with no joints of
  ours on top of its own. `laid` says so, for the prompt.
*/
export async function laidTile(product: ApiProduct, size?: string): Promise<{ tile: LaidTile; drawn: boolean; laid: boolean }> {
  const [w, h] = sizeOf(size ?? product.size) ?? sizeOf(product.size) ?? [600, 600]
  const { image, drawn } = await tileFace(product)
  const repeat = drawn ? null : await findRepeat(image)
  if (repeat) {
    const cut = await sharp(image).extract({
      left: 0, top: 0,
      width: Math.max(1, Math.round(repeat.nx * repeat.px)),
      height: Math.max(1, Math.round(repeat.ny * repeat.py)),
    }).toBuffer()
    const widthMm = repeat.nx * w
    const heightMm = repeat.ny * h
    return { tile: { face: await loadFace(cut, widthMm, heightMm), widthMm, heightMm, joints: false }, drawn, laid: true }
  }
  return { tile: { face: await loadFace(image, w, h), widthMm: w, heightMm: h }, drawn, laid: false }
}

/*
  A TILE'S REFERENCE: a patch of it laid at true scale (see ai/tileStage.ts) —
  the repeat and the size, not just one square — at 1536 px, where a 400 mm
  tile is still 256 px and its spots are spots.

  A PHOTOGRAPHED tile also gets a CLOSE-UP down the right-hand third: a strip
  of its real surface at the photograph's own resolution, never scaled down.
  Laid at true scale a 1200 mm slab is a few hundred pixels across, which is
  too few for fine veining or grain to survive; the close-up is where the
  model sees them. The picture stays 1536 × 1536 — the same size, so the same
  price — the laid patch just gives up a third of its width.

  An image model cannot be trained on these tiles (OpenAI offers no
  fine-tuning for image models); what it is shown is the whole lever, so it is
  shown the real surface at full detail.
*/
export const CLOSEUP_SHARE = 1 / 3

export async function tileReference(product: ApiProduct, size?: string): Promise<ReferenceImage> {
  const { tile, drawn, laid } = await laidTile(product, size)
  const label = `tile ${product.name}`
  const swatch = await laidSwatch(tile)
  if (drawn) return { data: swatch, mime: 'image/png', label, drawn, laid }

  const PX = 1536
  const stripW = Math.round(PX * CLOSEUP_SHARE)
  const { image } = await tileFace(product)
  const meta = await sharp(image).metadata()
  const W = meta.width ?? 0, H = meta.height ?? 0
  /* Native pixels from the middle of the surface; enlarged only if the photograph is smaller than the strip. */
  const cw = Math.min(W, stripW), ch = Math.min(H, PX)
  const closeUp = await sharp(image).removeAlpha()
    .extract({ left: Math.max(0, Math.floor((W - cw) / 2)), top: Math.max(0, Math.floor((H - ch) / 2)), width: cw, height: ch })
    .resize(stripW, PX, { fit: 'cover' })
    .toBuffer()
  const data = await sharp({ create: { width: PX, height: PX, channels: 3, background: '#ffffff' } })
    .composite([
      { input: await sharp(swatch).extract({ left: 0, top: 0, width: PX - stripW - 6, height: PX }).toBuffer(), left: 0, top: 0 },
      { input: closeUp, left: PX - stripW, top: 0 },
    ])
    .png().toBuffer()
  return { data, mime: 'image/png', label, drawn, laid }
}

/*
  THE TILE LAYOUT, for a room the AI is to invent: floor, walls and feature
  wall laid from the board's tiles at their exact sizes. Surfaces follow the
  placements; a wall with no tile on the board is left as plain paint for the
  model to finish.
*/
export async function stageReference(
  placed: { surface: string; product: ApiProduct; size?: string }[],
): Promise<ReferenceImage> {
  const lay = async (surface: string) => {
    const p = placed.find((x) => x.surface === surface)
    return p ? (await laidTile(p.product, p.size)).tile : undefined
  }
  const data = await renderStage({
    floor: await lay('Floor'),
    walls: await lay('Walls'),
    feature: await lay('Feature wall'),
  })
  return { data, mime: 'image/png', label: 'room layout' }
}

/*
  The client's room photograph, and the shape the result should take — a
  mockup of an upright photo should itself be upright.
*/
export async function roomReference(storageKey: string): Promise<{ ref: ReferenceImage; aspect: GenerateRequest['aspect'] }> {
  const source = await storage.get(`${storageKey}/full.webp`)
  if (!source) throw new Error('The room photo could not be found. Upload it again.')
  const image = sharp(source)
  const meta = await image.metadata()
  const ratio = (meta.width ?? 4) / (meta.height ?? 3)
  const aspect: GenerateRequest['aspect'] =
    ratio >= 1.6 ? '16:9' : ratio >= 1.4 ? '3:2' : ratio >= 1.15 ? '4:3' : ratio >= 0.87 ? '1:1' : ratio >= 0.72 ? '3:4' : '2:3'
  const data = await image.resize(1536, 1536, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
  return { ref: { data, mime: 'image/jpeg', label: 'room photo' }, aspect }
}
