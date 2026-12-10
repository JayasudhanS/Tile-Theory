import sharp from 'sharp'
import { storage } from '../storage/index.js'
import { tileFaceSvg } from '../render/tileFace.js'
import { findRepeat, laidSwatch, loadFace, renderStage, sizeOf, stageFrame, STAGE_ROOM, tilePatch, jointPhase, zoneLayout, type LaidTile, type StageRoom, type StageSurfaces } from './tileStage.js'
import { floorCount, wallCount, type RoomSpec } from './roomSpec.js'
import type { ApiProduct } from '../repo/catalogue.js'
import type { GenerateRequest, ReferenceImage } from './imageGen.js'
import { inferTileSize, isSheet, patternKind, patternRule, scaleAnchors, sizeLabel } from './tileRules.js'
import { refinedFace, toReferenceJpeg } from './refineReference.js'
import { surfacesFromNames, type NamedTile, type Said } from './promptPlacement.js'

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

export const SURFACES = ['Floor', 'Walls', 'Feature wall', 'Left wall', 'Right wall', 'Accents', 'Skirting', 'Shower walls', 'Backsplash', 'Floor and walls'] as const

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

/*
  WHERE EACH TILE GOES, AS THE BRIEF SAYS IT. "use tile 1 for wall, tile 2 for
  floor", "floor: tile 2", "walls with tile 1", "tile 3 on the feature wall" —
  tile N being the Nth tile on the board. Returns a surface per tile, or
  undefined where the brief does not say. Without this the board order alone
  decided, and "tile 1 for the wall" was laid on the floor.
*/
export type Surface = (typeof SURFACES)[number]
export function surfaceOf(word: string): Surface | undefined {
  const w = word.toLowerCase().replace(/\s+/g, ' ').trim()
  if (/^(feature|back|accent) wall/.test(w)) return 'Feature wall'
  if (/^left( side)? wall/.test(w)) return 'Left wall'
  if (/^right( side)? wall/.test(w)) return 'Right wall'
  if (/^(main|side|bathroom|kitchen|bedroom|other|all) walls?/.test(w)) return 'Walls'
  if (/^walls?/.test(w)) return 'Walls'
  if (/^floor/.test(w)) return 'Floor'
  if (/^(skirting|base ?(tiles?|boards?)|baseboards?|wall base|cove base|plinth)/.test(w)) return 'Skirting'
  if (/^shower/.test(w)) return 'Shower walls'
  if (/^((counter ?top|counter|vanity|kitchen|basin|sink) )?(splash ?back|back ?splash)/.test(w)) return 'Backsplash'
  if (/^accents?/.test(w)) return 'Accents'
  if (/^(everywhere|all over|throughout|floors? ?(and|&) ?walls?|walls? ?(and|&) ?floors?)/.test(w)) return 'Floor and walls'
  return undefined
}
const SURF = String.raw`((?:feature|back|left|right|main|side|bathroom|kitchen|bedroom|other)\s+walls?|walls?|floor(?:ing)?|accents?|skirting|base\s*(?:tiles?|boards?)|baseboards?|shower(?:\s+(?:walls?|area|cubicle|enclosure))?|(?:(?:counter\s*top|countertop|vanity|kitchen)\s+)?(?:splash\s*back|back\s*splash))`
const TILE_N = String.raw`(?:tile|t)\s*#?\s*(\d+)`
/* "tile 3", and lists of them: "tile 3 and 4", "tiles 3 & 4", "tile 3, tile 4", "t3 + t4". */
const TILE_LIST = String.raw`(?:tiles?|t)\s*#?\s*(\d+(?:\s*(?:,|and|&|\+)\s*(?:(?:tiles?|t)\s*#?\s*)?\d+)*)`
const TILE_THEN_SURF = new RegExp(String.raw`\b${TILE_LIST}\s*(?:is\s+|are\s+)?(?:for|on|as|in|to|at)\s+(?:the\s+|a\s+|an\s+|all\s+(?:the\s+)?)?${SURF}`, 'gi')
const SURF_THEN_TILE = new RegExp(String.raw`\b${SURF}\s*(?:with|using|in|:|=|-)?\s*${TILE_N}`, 'gi')
const TILE_THEN_HIGHLIGHT = new RegExp(String.raw`\b${TILE_LIST}\s*(?:is\s+|are\s+)?(?:for|as|in|to)\s+(?:the\s+|a\s+|an\s+)?highlight(?:er|ers|ing)?\b`, 'gi')
const numbersIn = (list: string) => list.match(/\d+/g) ?? []

export function surfacesFromBrief(text: string, count: number): (Surface | undefined)[] {
  const out: (Surface | undefined)[] = new Array(count).fill(undefined)
  const put = (n: string, word: string) => {
    const i = Number(n) - 1
    const s = surfaceOf(word)
    if (i >= 0 && i < count && s && !out[i]) out[i] = s
  }
  for (const m of (text ?? '').matchAll(TILE_THEN_SURF)) for (const n of numbersIn(m[1]!)) put(n, m[2]!)
  for (const m of (text ?? '').matchAll(SURF_THEN_TILE)) put(m[2]!, m[1]!)
  return out
}

/*
  "tile 3 and 4 as highlighter" — highlighters BY NUMBER, as they already were
  by name. Missed in a live run (Nov 2026): tiles 3 and 4 fell to the admin's
  defaults and the walls tile lost two of its walls.
*/
export function highlightsFromBrief(text: string, count: number): boolean[] {
  const out = new Array<boolean>(count).fill(false)
  for (const m of (text ?? '').matchAll(TILE_THEN_HIGHLIGHT)) for (const n of numbersIn(m[1]!)) { const i = Number(n) - 1; if (i >= 0 && i < count) out[i] = true }
  return out
}

/*
  WHERE EACH TILE GOES — the customer's words first, the admin's default
  second, and never an error.

    1. SAID     the description, by tile name ("chessboard marble as a floor
                tile") or number ("tile 2 on the walls"); an older app's
                per-tile choice (`assigned`) counts as said too.
    2. DEFAULT  a tile the words leave out goes where the ADMIN says it is laid
                (the product's Application: "Floor", "Wall", "Wall & floor").
                This is never shown on the moodboard — it only fills a gap.
    3. ANYTHING the room still has free, so a picture is always made.

  NO CONSTRAINTS on combinations: two tiles on one surface is a design, not a
  mistake ("the floor use both the combination"). They are laid TOGETHER on
  it — alternating, a checkerboard of the two (ai/tileStage.ts mix) — except
  that two WALL tiles first share out the walls that are free (feature wall,
  then one side each), because that is what "wall tile … wall too" means.

  A HIGHLIGHTER is the feature wall when nothing else claims it, else an accent.
*/
export interface Resolved {
  placements: Placement[]
  /** 1-based tile numbers the words did not place — they took the admin's default (for the log). */
  defaulted: number[]
  /** Kept for older callers; always empty — no combination is refused any more. */
  unassigned: number[]
  conflicts: string[]
}

/* "Wall & floor", "Floor", "Wall" → what the admin allows. Empty means either. */
function adminSays(category = ''): { floor: boolean; wall: boolean } {
  const c = category.toLowerCase()
  const floor = /floor/.test(c), wall = /wall/.test(c)
  return floor || wall ? { floor, wall } : { floor: true, wall: true }
}

export function resolvePlacements(
  productIds: string[], sizes: Record<string, unknown>, assigned: Record<string, unknown> = {}, brief = '',
  /** The tiles' names, codes and admin Application, in board order. */
  names: NamedTile[] = [],
): Resolved {
  /*
    "Tile 2" is a NAME when the board holds a product called "Tile-2" (the
    catalogue has Tile-1 and Tile-2): then the words are read by name only, and
    never as "the second tile on the board", which may be another tile.
  */
  const numbersAreNames = names.some((n) => /^tiles?[\s\-_]*\d+$/i.test(n.name.trim()))
  const said = numbersAreNames ? [] : surfacesFromBrief(brief, productIds.length)
  const highlighted = numbersAreNames ? [] : highlightsFromBrief(brief, productIds.length)
  const byName = names.length === productIds.length ? surfacesFromNames(brief, names) : []
  const picked: (Said | undefined)[] = productIds.map((id, i) => surfaceOf(String(assigned[id] ?? '')) ?? said[i] ?? (highlighted[i] ? 'Highlight' : undefined) ?? byName[i])

  /* A tile laid everywhere takes the floor and the walls. */
  const claimed = () => new Set(picked.flatMap((s) => (s === 'Floor and walls' ? ['Floor', 'Walls', s] : s ? [s] : [])))
  /*
    A highlighter takes the feature wall; a second one a side wall nobody named
    — laid by the layout, so its count and grid are drawn — and only then the
    accents, which the AI places freely and the layout cannot count.
  */
  picked.forEach((s, i) => {
    if (s !== 'Highlight') return
    const taken = claimed()
    picked[i] = (['Feature wall', 'Left wall', 'Right wall'] as const).find((w) => !taken.has(w)) ?? 'Accents'
  })

  /*
    The admin's default, only where the words were silent — and placed so a
    combination happens only where the admin leaves no choice. Tiles that may
    go on ONE kind of surface are placed first; a tile allowed on both then
    takes whichever is still free. (Placed in board order, a 'Wall & floor'
    penny round took the floor first and pushed two floor-only tiles into a
    three-way floor checker nobody asked for.)
  */
  const defaulted: number[] = []
  const open = picked.map((s, i) => (s ? -1 : i)).filter((i) => i >= 0)
  const flexible = (i: number) => { const c = adminSays(names[i]?.category); return c.floor && c.wall }
  for (const i of [...open.filter((i) => !flexible(i)), ...open.filter(flexible)]) {
    defaulted.push(i + 1)
    const can = adminSays(names[i]?.category)
    const taken = claimed()
    picked[i] = can.floor && (!can.wall || !taken.has('Floor')) ? 'Floor'
      : can.wall ? 'Walls'
      : 'Floor'
  }
  defaulted.sort((a, b) => a - b)

  /* Two or more tiles for "the walls": share out the free wall planes first. */
  /* Who keeps 'the walls': a tile the customer named first, then a wall-only tile, then one the admin allows anywhere. */
  const rank = (i: number) => (!defaulted.includes(i + 1) ? 0 : flexible(i) ? 2 : 1)
  const wallTiles = picked.map((s, i) => (s === 'Walls' ? i : -1)).filter((i) => i >= 0).sort((a, b) => rank(a) - rank(b) || a - b)
  if (wallTiles.length > 1) {
    const free: Surface[] = (['Feature wall', 'Left wall', 'Right wall'] as const).filter((s) => !picked.includes(s))
    if (free[0] === 'Feature wall' && wallTiles.length === 2) picked[wallTiles[1]!] = 'Feature wall'
    else {
      const sides = free.filter((s) => s !== 'Feature wall')
      /* The first wall tile keeps "Walls" when there are more tiles than sides; the rest take a side each, then mix. */
      const movers = wallTiles.length > sides.length ? wallTiles.slice(1) : wallTiles
      movers.forEach((t, k) => { if (sides[k]) picked[t] = sides[k] })
    }
  }
  /*
    A "walls" tile whose every wall is named for another tile would be laid
    nowhere (Nov 2026 stress test: five tiles, Sand Diagonal on "walls" with
    the feature, left and right walls all named — it vanished). It is laid
    TOGETHER with the left wall's tile, the customer's combination, never lost.
  */
  const everyWallNamed = (['Feature wall', 'Left wall', 'Right wall'] as const).every((w) => picked.includes(w))
  picked.forEach((s, i) => { if (s === 'Walls' && everyWallNamed) picked[i] = 'Left wall' })

  const placements = productIds.map((productId, i) => {
    const size = cleanSize(sizes[productId])
    return { surface: picked[i] as Surface, productId, ...(size ? { size } : {}) }
  })
  return { placements, defaulted, unassigned: [], conflicts: [] }
}

/* The old order-based assignment, kept only for admin-ordered TTMockup rooms and older callers. */
export function placementsFor(productIds: string[], sizes: Record<string, unknown> = {}, said: (Surface | undefined)[] = []): Placement[] {
  /* Tiles the brief places go where it says; the rest take the surfaces left, in the usual order. */
  const taken = new Set(said.filter(Boolean))
  /* Zones (skirting, shower walls, backsplash) are only ever asked for, never handed out. */
  const free = SURFACES.slice(0, 6).filter((s) => !taken.has(s))
  let next = 0
  return productIds.map((productId, i) => {
    const size = cleanSize(sizes[productId])
    const surface = said[i] ?? free[Math.min(next++, free.length - 1)] ?? 'Accents'
    return {
      surface,
      productId,
      ...(size ? { size } : {}),
    }
  })
}

/*
  A ZONE THE LAYOUT DRAWS (ai/tileStage.ts zonesFor), in the brief's words: where
  it is, and the fixtures that go with it — so the tray, glass, counter and basin
  are built where the tiles already are, not the tiles moved to where the model
  would put a counter (Nov 2026: a splashback run the length of the wall, from
  the floor to the mirror, in both generations).
*/
const fmtM = (m: number) => `${Math.round(m * 100) / 100} m`
export function zoneWords(surface: string, room: StageRoom): string | null {
  const z = zoneLayout(room)
  if (surface === 'Shower walls') return `exactly as reference image 1 draws it — the back-left corner, ${fmtM(z.shower.along)} along the back wall and ${fmtM(z.shower.deep)} along the left wall, tiled from the floor to ${fmtM(z.shower.high)} and no further. Build the shower THERE: its tray on the floor in that corner, the glass screen standing along the open edges of the tiling, the shower head and mixer on those tiles`
  if (surface === 'Backsplash') return `exactly the band reference image 1 draws on the right-hand wall — from ${Math.round(z.splash.bottom * 1000)} mm to ${Math.round(z.splash.top * 1000)} mm above the floor and ${fmtM(z.splash.length)} long — and the plain block drawn under it IS the counter (the vanity, in a bathroom). Build the counter exactly there and that size: wall-hung, its top at ${Math.round(z.vanity.top * 1000)} mm, ${fmtM(z.vanity.length)} long and ${fmtM(z.vanity.deep)} deep, styled to suit the brief, with the basin and taps on it. The splashback is exactly as long as the counter and ends square with it: it never runs past the counter's ends, along the rest of the wall or down to the floor, and below the counter the wall stays plain, with its skirting. A mirror or cabinet goes ABOVE the band (from about ${Math.round((z.splash.top + 0.05) * 1000)} mm up), never over its tiles`
  return null
}
export function zoneCount(surface: string, room: StageRoom, dims: readonly [number, number]): string | null {
  const z = zoneLayout(room)
  const n = (v: number) => { const x = Math.round(v * 10) / 10; return Math.abs(x - Math.round(x)) < 0.05 ? String(Math.round(x)) : x.toFixed(1) }
  if (surface === 'Shower walls') return `${n((z.shower.along * 1000) / dims[0])} tiles across the back wall and ${n((z.shower.deep * 1000) / dims[0])} along the left wall, ${n((z.shower.high * 1000) / dims[1])} courses high`
  if (surface === 'Backsplash') return `${n((z.splash.length * 1000) / dims[0])} tiles along the counter × ${n(((z.splash.top - z.splash.bottom) * 1000) / dims[1])} course${(z.splash.top - z.splash.bottom) * 1000 / dims[1] > 1.05 ? 's' : ''} high`
  return null
}

const SURFACE_WORDS: Record<string, string> = {
  Floor: 'the floor, across the whole visible floor area',
  Walls: 'every wall not given its own tile',
  'Left wall': 'the left-hand side wall only',
  'Right wall': 'the right-hand side wall only',
  'Feature wall': 'exactly one feature wall — the one behind the focal point (a TV unit, bed, vanity or counter)',
  Accents: 'small accent areas only: a splashback, a niche, a counter front or a step riser',
  'Floor and walls': 'the floor AND every wall — this one tile throughout the room: the whole visible floor and every wall from floor to ceiling',
  Skirting: 'the SKIRTING only — one row of pieces cut from this tile, about 100 mm (4 in) high, along the foot of every wall where it meets the floor, exactly as reference image 1 draws it; its vertical joints line up with the floor joints, a thin joint runs along its top edge, and above it the wall keeps its own tile or paint. It is never laid on the floor',
  'Shower walls': 'the walls INSIDE the shower enclosure only — from the floor to about 2.1 m, stopping in a straight line at the edge of the shower screen; every wall outside the shower keeps its own tile or paint',
  Backsplash: 'the splashback above the countertop only — the strip of wall from the countertop to about 600 mm above it, exactly as long as the counter and stopping square at both counter ends; never the whole wall',
}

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
    ` (swap those two when it is laid the other way round). Each tile is ${w}×${h} mm between joints`
}

/*
  THE BRIEF SENT TO THE MODEL — only what is particular to THIS picture.

  The rules every picture follows (fidelity, scale, straight joints, light,
  the room, the self-check) are the RULEBOOK in ai/tileRules.ts, sent as the
  system instruction. The brief is the room and a short spec card per tile:

    which reference   by position AND by name, so either channel alone is
                      enough to put the right tile on the right surface.
    what it is        type, finish, colour, and its size in FEET first
                      (1 × 1 ft (300 × 300 mm)), the way a showroom quotes.
    how it is built   ONE rule for its pattern kind — a penny round is
                      circles in offset rows, a metro a running bond — with
                      numbers the model can check its drawing against.
    how many          in a room of known size, the exact count drawn in the
                      layout; otherwise how many fit a 3.5 m wall.

  The client's own words go first and again last, as the thing to satisfy.
  The old brief re-stated every rule in long prose; at ~6,000 characters it
  contradicted itself ("about 12 across" beside "exactly that many") and the
  model weighed the wrong half.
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
  /** Tiles whose ONE face is printed with a lattice of shapes, and how many across and down. */
  motifTiles?: Record<string, { nx: number; ny: number }>
  /** Mosaics sold as sheets: the size of one piece on the sheet, in mm. */
  pieces?: Record<string, { w: number; h: number }>
  /** One tile as LAID (width across, height up) where its photo turns it — a metro lying down is 300 × 75. */
  laidAs?: Record<string, { w: number; h: number }>
  /** The room the layout was drawn in (ai/roomSpec.ts): its size, and so the exact tile counts. */
  room?: RoomSpec
  /** A tile photo's long side over its short side — how a tile with no size is told apart (plank, 1:2, square). */
  faceAspect?: Record<string, number>
}): string {
  const offset = opts.hasRoom || opts.stage ? 2 : 1
  const drawn = new Set(opts.drawnTiles ?? [])
  const laid = new Set(opts.laidTiles ?? [])

  /*
    EVERY TILE'S SIZE, ONCE. The size chosen for this room wins over the
    catalogue's own; a tile with neither gets the standard format for its kind
    and surface (tileRules.inferTileSize), and the brief says so — it no longer
    falls back silently to 600 × 600.
  */
  const resolved = opts.placed.map(({ surface, product, size: chosen }) => {
    const given = chosen ?? product.size
    if (sizeOf(given)) return { size: given, inferred: null as string | null }
    const guess = inferTileSize(product, surface, opts.description, opts.faceAspect?.[product.id])
    return { size: guess.size, inferred: guess.why }
  })

  const tiles = opts.placed.map(({ surface, product }, i) => {
    const size = resolved[i]!.size
    const as = opts.laidAs?.[product.id]
    const dims: [number, number] = as ? [as.w, as.h] : sizeOf(size) ?? [600, 600]
    /* Counted the way it is LAID, so the brief and the layout name the same number of courses. */
    const laidSize = `${dims[0]}x${dims[1]}`
    const motif = opts.motifTiles?.[product.id]
    const piece = opts.pieces?.[product.id]
    const facts = { laid: laid.has(product.id), motif, piece }
    const kind = patternKind(product, facts, dims)
    const what = [product.type, `${product.finish} finish`, product.colour].filter(Boolean).join(', ')
    const unit = piece ? `sold as ${sizeLabel(size)} mesh sheets` : `each tile ${sizeLabel(size)}`
    const word = piece ? 'sheet' : 'tile'

    /* In a room of known size the count is not "about": it is the number drawn in the layout. */
    const room = opts.stage ? opts.room : undefined
    const floor = room && surface === 'Floor' ? floorCount(room, laidSize) : null
    const zone = room ? zoneCount(surface, room, dims) : null
    const wall = room && (surface === 'Walls' || surface === 'Feature wall' || surface === 'Left wall' || surface === 'Right wall')
      ? wallCount(surface === 'Feature wall' ? room.widthM : room.depthM, room.heightM, laidSize) : null
    /* A sheet's own joints do not show once laid, so there is nothing of it to count: the pieces are the scale. */
    const scale = piece
      ? `Each sheet covers ${dims[0]}×${dims[1]} mm${room ? ` of a ${room.label} room` : ''}, and the joints between sheets do not show: what shows is the fine grid of pieces, at exactly the scale drawn in the layout.`
      : floor
      ? `In this room the floor is ${room!.label}${room!.stated ? '' : ' (the usual size of such a room)'} and holds exactly ${floor.label} of this ${word}, wall to wall — count them in the layout and keep that number. Each ${word} is ${dims[0]}×${dims[1]} mm between joints.`
      : wall ? `In this room that is exactly ${wall}, as drawn in the layout. Each ${word} is ${dims[0]}×${dims[1]} mm between joints.`
      : zone ? `In this room that is exactly ${zone}, as drawn in the layout. Each ${word} is ${dims[0]}×${dims[1]} mm between joints.`
      : `${scaleNote(laidSize)}.`

    /* A drawn face is copied as drawn — telling the model to "tone it down" lost the texture clients saw on the card. */
    const fidelity = drawn.has(product.id)
      ? 'This tile has no photograph yet: its reference is the face the app draws from its colour and finish. Match that colour, finish and surface exactly as drawn, and add no veining, spots or pattern the reference does not show.'
      : laid.has(product.id) && !piece
      ? 'Its reference photograph shows it ALREADY LAID: those shapes, joints and that bond ARE the tile. Reproduce them at the scale shown — never re-lay it as plain squares and never put a second grid over it.'
      : 'Reproduce its colour, veining, pattern, texture and sheen exactly as the reference shows them — every spot, chip and vein at the size and spacing shown, tile after tile.'

    return [
      drawn.has(product.id)
        ? `T${i + 1} · ${product.code} · "${product.name}" — reference image ${i + offset}, a ${swatchMetres(size)} patch of it laid at true scale.`
        : `T${i + 1} · ${product.code} · "${product.name}" — reference image ${i + offset}: left, a ${swatchMetres(size, CLOSEUP_SHARE)} patch laid at true scale; right, its real surface up close.`,
      `   Lay it on: ${SURFACE_WORDS[surface] ?? surface.toLowerCase()}.${room && zoneWords(surface, room) ? `\n   Where: ${zoneWords(surface, room)}.` : ''}`,
      ...(() => {
        /* Tiles that SHARE this surface are laid together, alternating — say so, by ID, so neither is dropped. */
        const mates = opts.placed.map((p, j) => ({ p, j })).filter(({ p, j }) => j !== i && p.surface === surface)
        return mates.length
          ? [`   Laid TOGETHER with ${mates.map(({ p, j }) => `T${j + 1} "${p.product.name}"`).join(" and ")} on this same surface: the tiles alternate one by one in a checkerboard, exactly as reference image 1 lays them. Keep every one of them — never let one tile take over the surface.`]
          : []
      })(),
      `   What it is: ${what}; ${unit}.`,
      resolved[i]!.inferred
        ? `   Size: not given in the catalogue — laid as ${sizeLabel(size)}, ${resolved[i]!.inferred}. Keep exactly that size on every ${word}.`
        : `   Size: ${sizeLabel(size)}, as stated — locked: keep this exact proportion and size, never stretched or cropped to another shape.`,
      `   How it is built — ${patternRule(kind, dims, facts, product.colour)}`,
      `   Scale: ${scale}`,
      ...(piece ? [] : [`   Scale anchors: ${scaleAnchors(dims, surface)}.`]),
      `   ${fidelity}`,
    ].join('\n')
  })

  const brief = opts.description.trim() || 'a calm, contemporary room'
  const frame = stageFrame(opts.room ?? STAGE_ROOM)

  const scene = opts.stage
    ? [
        `REFERENCE IMAGE 1 IS THE TILE LAYOUT OF THIS ROOM${opts.room ? ` (${opts.room.widthM} m wide, ${opts.room.depthM} m deep, ${opts.room.heightM} m high)` : ''}, drawn to exact scale from the real tiles.`,
        'It is shot the way tile catalogues are: a level camera looking straight at the back wall (one-point perspective),',
        'verticals perfectly vertical, horizon a little above the middle so the floor fills the lower part of the frame.',
        `FRAME CHECK — keep these exactly: the back wall faces the camera square, its left corner ${frame.left}% and its right corner`,
        `${frame.right}% of the way across the frame, its top edge ${frame.top}% and the line where it meets the floor ${frame.bottom}% of the way down.`,
        'The side walls run from those corners straight out to the frame edges. Do not narrow, widen, move or add a wall.',
        'This is an EDIT of reference image 1, not a new picture: keep its camera position, angle and lens, every wall,',
        'corner and floor line, and every tile, joint, colour and spot exactly where it is. Onto that same view add',
        'furniture sized to this room, a window with daylight set into a tiled wall (the tiles around it stay as drawn),',
        'skirting, bright, even catalogue daylight and calm styling, and give the tiles real light, shadow and reflection for their finish.',
        'Finish it to the standard of a premium tile-showroom catalogue photograph.',
      ]
    : opts.hasRoom
    ? [
        'REFERENCE IMAGE 1 IS THE CLIENT\'S OWN ROOM. This is a retiling of that exact room, not a new one:',
        'keep its architecture, walls, windows, doors, ceiling height, furniture layout, camera position, lens,',
        'perspective and daylight. If it is unfinished, finish it into a furnished interior that suits the brief,',
        'keeping every structural line and the camera where they are. Lay the tiles at the real-world scale below,',
        'in straight courses aligned to the room, matching the grid in each tile\'s swatch.',
      ]
    : [
        'Create a new photorealistic interior photograph that suits the brief: a real room at standing eye level, with',
        'bright, even catalogue daylight and calm styling, to the standard of a premium tile-showroom catalogue.',
        'Lay the tiles at the real-world scale below, in straight courses aligned to the room, matching each swatch\'s grid.',
      ]

  /*
    THE GRID CHECK — every tiled surface's exact count, as numbered steps the
    model works through before it finishes. Google's own guidance for its image
    models is to be specific with numbers and to break a complex picture into
    steps; it has no rule for counting, so the counts are the layout's own
    (reference image 1, drawn to scale) stated once more, surface by surface.
    Lines printed inside a tile (a stone's sub-squares, an oak slab's blocks)
    were being drawn as joints — 6-inch "tiles" on a 1 ft wall (Nov 2026) — so
    the check ends on that.
  */
  const gridCheck = opts.stage && opts.room ? (() => {
    const r = opts.room!
    const n = (v: number) => { const x = Math.round(v * 10) / 10; return Math.abs(x - Math.round(x)) < 0.05 ? String(Math.round(x)) : x.toFixed(1) }
    const on = (s: string) => opts.placed.some((p) => p.surface === s)
    const lines: string[] = []
    const done = new Set<string>()
    opts.placed.forEach(({ surface, product }, i) => {
      /* Tiles laid together on one surface are counted once, by its cell. */
      if (done.has(surface)) return
      done.add(surface)
      const as = opts.laidAs?.[product.id]
      const dims = as ? [as.w, as.h] as const : sizeOf(resolved[i]!.size) ?? [600, 600] as const
      const laid = `${dims[0]}x${dims[1]}`
      const name = `T${i + 1} "${product.name}", ${dims[0]} × ${dims[1]} mm`
      const wall = (spanM: number) => `${n((spanM * 1000) / dims[0])} along it × ${n((r.heightM * 1000) / dims[1])} from floor to ceiling`
      if (opts.pieces?.[product.id]) { lines.push(`${surface} (${name} sheets): a fine, even grid of pieces at exactly the layout's scale — the joints between sheets do not show.`); return }
      if (surface === 'Floor' || surface === 'Floor and walls') {
        const f = floorCount(r, laid)
        if (f) lines.push(`Floor (${name}): ${n(f.across)} tiles along the back wall's bottom edge, and ${n(f.deep)} from the back wall to the front of the room (the nearest rows run out of the frame).`)
        if (surface === 'Floor and walls') lines.push(`Walls (${name}, the same tile): back wall ${wall(r.widthM)}; each side wall ${wall(r.depthM)}.`)
      } else if (surface === 'Skirting') lines.push(`Skirting (${name}): one row of pieces 100 mm high at the foot of every wall — ${n((r.widthM * 1000) / dims[0])} pieces along the back wall, ${n((r.depthM * 1000) / dims[0])} along each side wall — never on the floor.`)
      else if (surface === 'Shower walls' || surface === 'Backsplash') lines.push(`${surface} (${name}): ${surface === 'Shower walls' ? 'inside the shower enclosure only, in the corner reference image 1 draws' : 'only the band reference image 1 draws above the countertop'} — ${zoneCount(surface, r, dims)}; nowhere else.`)
      else if (surface === 'Feature wall') lines.push(`Back wall (${name}): ${wall(r.widthM)}.`)
      else if (surface === 'Left wall' || surface === 'Right wall') lines.push(`${surface} (${name}): ${wall(r.depthM)}.`)
      else if (surface === 'Walls') {
        const sides = on('Left wall') || on('Right wall') ? [] : [`each side wall ${wall(r.depthM)}`]
        lines.push(`Walls (${name}): ${[...(on('Feature wall') ? [] : [`back wall ${wall(r.widthM)}`]), ...sides].join('; ') || 'as drawn'}.`)
      }
    })
    return lines.length
      ? ['', 'GRID CHECK — before you finish, count each surface on your picture, one at a time, and make it match reference image 1:',
          ...lines.map((l, k) => `  ${k + 1}. ${l}`),
          `  ${lines.length + 1}. Count only the joints drawn in reference image 1. Lines, blocks or squares printed inside a tile are its face — never extra joints, never smaller tiles.`]
      : []
  })() : []

  return [
    `THE CLIENT'S BRIEF: ${brief}`,
    '',
    ...scene,
    '',
    `THE TILES — ${opts.placed.length}, each with its own reference image:`,
    ...tiles,
    ...gridCheck,
    '',
    'Never substitute, recolour, restyle or "improve" a tile. Follow the rulebook, run its checks, then',
    `photograph the finished result: ${brief}`,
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
/*
  One generation reads each tile's picture several times (the layout, the
  swatch, the close-up, the full-size layers) and its 360° reads it again a
  minute later. Kept for a few minutes, it is fetched from storage once.
*/
const FACES = new Map<string, { at: number; image: Buffer }>()
async function stored(key: string): Promise<Buffer | null> {
  const hit = FACES.get(key)
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.image
  const image = await storage.get(key)
  if (!image) return null
  FACES.set(key, { at: Date.now(), image })
  if (FACES.size > 24) FACES.delete(FACES.keys().next().value!)
  return image
}

export async function tileFace(product: ApiProduct): Promise<{ image: Buffer; drawn: boolean }> {
  const candidates = [
    product.textureKey && `${product.textureKey}/full.webp`,
    product.imageKey && `${product.imageKey}/full.webp`,
    product.imageKey && `${product.imageKey}/card.webp`,
  ].filter((k): k is string => Boolean(k))

  for (const key of candidates) {
    const source = await stored(key)
    /* Cleaned once per photograph (ai/refineReference.ts): border trimmed, light evened. */
    if (source) return { image: await refinedFace(key, source), drawn: false }
  }
  return { image: Buffer.from(tileFaceSvg(product, FACE_PX)), drawn: true }
}

/*
  THE SAME WORK, NOT DONE TWICE. One mockup lays each tile for the layout, the
  swatch and the full-size layers, and "Regenerate" or "Swap tiles" asks for
  exactly the same tiles a moment later. Results are kept for ten minutes,
  keyed by everything that changes them — a new photograph is a new key.
*/
const MEMO_MS = 10 * 60_000
function memo<T>(store: Map<string, { at: number; value: Promise<T> }>, key: string, make: () => Promise<T>, max = 32): Promise<T> {
  const hit = store.get(key)
  if (hit && Date.now() - hit.at < MEMO_MS) return hit.value
  const value = make()
  store.set(key, { at: Date.now(), value })
  /* A failure is not remembered. */
  value.catch(() => { if (store.get(key)?.value === value) store.delete(key) })
  if (store.size > max) store.delete(store.keys().next().value!)
  return value
}
const faceId = (p: ApiProduct) =>
  [p.id, p.textureKey ?? '', p.imageKey ?? '', p.faceShows, p.type, p.name, p.colour, p.finish].join('|')

/*
  The tile as laid in this room: its face, at the size chosen on the board.

  A photograph of the tile ALREADY LAID (see findRepeat) is not one tile: it
  is cut to a whole number of repeats — so it continues seamlessly into its
  own copy — and laid at the size that many tiles cover, with no joints of
  ours on top of its own. `laid` says so, for the prompt.
*/
/*
  ONE TILE, OR SEVERAL LAID? The admin says (products.faceShows), because the
  picture cannot: a 300 mm tile PRINTED with a lattice of diamonds and a sheet
  of small diamond tiles laid together look the same to an edge detector.

    'single' (the default)  the photograph is one tile at its stated size. If
                            its face repeats inside itself, that is a printed
                            pattern: it is laid whole, and `motif` says how
                            many shapes one tile carries, so the brief can tell
                            the model those are not separate tiles.
    'laid'                  the photograph is tiles already laid: each repeat
                            is one tile (hexagons, mosaics, a motif grid).

  The owner's report (Nov 2026): a 1 x 1 ft tile printed with diamonds came
  back with each diamond drawn as a whole tile — the app had decided on its
  own that the photograph was laid tiles.
*/
/*
  WHICH WAY THE TILES LIE, AND HOW MANY TO A REPEAT.

  findRepeat measures the photograph's repeat; it cannot know the tile. Two
  things made a laid photograph come out at the wrong size:

    turned      a 75 × 300 metro photographed lying down repeats 300 across
                and 75 down. Read as 75 across, every brick was laid on end.
    offset      penny rounds, hexagons and brick bond only line up again every
                SECOND row (or column), so one repeat holds two tiles that way.
                Read as one, each tile was stretched to twice its height.

  So the listed size is tried both ways round, and each axis of the repeat as
  one or two tiles, and the reading whose proportions match the tile best is
  used. Only a clear match (within 15 %) is taken; otherwise the repeat is read
  as before, one tile upright.
*/
export function fitRepeat(r: { px: number; py: number; nx: number; ny: number }, w: number, h: number) {
  const want = (a: number, b: number) => a / b
  let best = { err: Infinity, w, h, nx: r.nx, ny: r.ny }
  for (const [tw, th] of [[w, h], [h, w]] as const) {
    for (const kx of [1, 2]) {
      for (const ky of [1, 2]) {
        const err = Math.abs(Math.log((r.px / kx) / (r.py / ky) / want(tw, th)))
          /* The plain reading wins a near-tie: upright, one tile a repeat. */
          + (kx - 1 + ky - 1) * 0.02 + (tw === w ? 0 : 0.01)
        if (err < best.err) best = { err, w: tw, h: th, nx: r.nx * kx, ny: r.ny * ky }
      }
    }
  }
  return best.err < 0.15 ? best : { err: best.err, w, h, nx: r.nx, ny: r.ny }
}

export interface Laid {
  tile: LaidTile
  drawn: boolean
  laid: boolean
  motif?: { nx: number; ny: number }
  /** A mosaic sold as a mesh sheet: one piece on it, in mm (see tileRules.isSheet). */
  piece?: { w: number; h: number }
  /** One tile (or sheet) AS LAID, width across × height up: a metro photographed lying down is 300 × 75. */
  as: { w: number; h: number }
}

const LAID = new Map<string, { at: number; value: Promise<Laid> }>()

/* The refined face is one cached Buffer per photograph, so its repeat is measured once (~0.35 s each). */
const REPEATS = new WeakMap<Buffer, ReturnType<typeof findRepeat>>()
function repeatOf(image: Buffer) {
  let r = REPEATS.get(image)
  if (!r) { r = findRepeat(image); REPEATS.set(image, r) }
  return r
}

export function laidTile(product: ApiProduct, size?: string, facePx = 768): Promise<Laid> {
  return memo(LAID, `${faceId(product)}|${size ?? product.size}|${facePx}`, () => layTile(product, size, facePx))
}

async function layTile(product: ApiProduct, size: string | undefined, facePx: number): Promise<Laid> {
  const [w, h] = sizeOf(size ?? product.size) ?? sizeOf(product.size) ?? [600, 600]
  const { image, drawn } = await tileFace(product)
  const found = drawn ? null : await repeatOf(image)
  const repeat = product.faceShows === 'laid' ? found : null
  if (!repeat && found) {
    return { tile: { face: await loadFace(image, w, h, facePx), widthMm: w, heightMm: h, printed: true }, drawn, laid: false, motif: { nx: found.nx, ny: found.ny }, as: { w, h } }
  }
  if (repeat) {
    const cutW = Math.max(1, Math.round(repeat.nx * repeat.px))
    const cutH = Math.max(1, Math.round(repeat.ny * repeat.py))
    const cut = await sharp(image).extract({ left: 0, top: 0, width: cutW, height: cutH }).toBuffer()
    /*
      A MOSAIC SHEET: the listed size is the SHEET (1 × 1 ft), and the
      photograph is that one sheet. So the sheet's millimetres are spread over
      the photograph, and each piece is as small as it really is — a penny
      about 21 mm, not 300. Reading every penny as one "300 × 300 tile" is what
      drew a floor of giant circles.
    */
    if (isSheet(product)) {
      const meta = await sharp(image).metadata()
      const widthMm = (w * cutW) / (meta.width ?? cutW)
      const heightMm = (h * cutH) / (meta.height ?? cutH)
      /* Pieces are square-ish: offset rows (pennies, hexagons) hold two pieces a repeat. */
      const pieces = fitRepeat(repeat, 1, 1)
      const piece = { w: widthMm / pieces.nx, h: heightMm / pieces.ny }
      return { tile: { face: await loadFace(cut, widthMm, heightMm, facePx), widthMm, heightMm, joints: false }, drawn, laid: true, piece, as: { w, h } }
    }
    const fit = fitRepeat(repeat, w, h)
    /*
      A listed size the photograph cannot be (a 1:2 tile whose photo shows 1:4
      bricks) is laid anyway — but said, because the layout and the brief will
      then disagree and the model will pick one. The admin fixes the size.
    */
    if (fit.err >= 0.15) {
      console.warn(`  tiles    : ${product.code} "${product.name}" is listed ${w}×${h} mm but its photo repeats ` +
        `${Math.round(repeat.px)}×${Math.round(repeat.py)} px — check its size in the catalogue.`)
    }
    const widthMm = fit.nx * fit.w
    const heightMm = fit.ny * fit.h
    return { tile: { face: await loadFace(cut, widthMm, heightMm, facePx), widthMm, heightMm, joints: false }, drawn, laid: true, as: { w: fit.w, h: fit.h } }
  }
  return { tile: { face: await loadFace(image, w, h, facePx), widthMm: w, heightMm: h }, drawn, laid: false, as: { w, h } }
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

const REFS = new Map<string, { at: number; value: Promise<ReferenceImage> }>()

/*
  Built once per tile and size, and SENT AS JPEG (ai/refineReference.ts): the
  PNGs this used to send were 1–3 MB each, so a two-tile mockup uploaded about
  8 MB before the model could start.
*/
export function tileReference(product: ApiProduct, size?: string): Promise<ReferenceImage> {
  return memo(REFS, `${faceId(product)}|${size ?? product.size}`, async () => {
    const ref = await makeTileReference(product, size)
    return { ...ref, data: await toReferenceJpeg(ref.data), mime: 'image/jpeg' }
  })
}

async function makeTileReference(product: ApiProduct, size?: string): Promise<ReferenceImage> {
  const { tile, drawn, laid, motif, piece, as } = await laidTile(product, size)
  const label = `tile ${product.name}`
  const swatch = await laidSwatch(tile)
  if (drawn) return { data: swatch, mime: 'image/png', label, drawn, laid, as }

  const PX = 1536
  const stripW = Math.round(PX * CLOSEUP_SHARE)
  const { image } = await tileFace(product)
  const meta = await sharp(image).metadata()
  const W = meta.width ?? 0, H = meta.height ?? 0

  /*
    A PRINTED tile (a checker, a diamond lattice on ONE tile) gets WHOLE tiles
    in the right-hand panel, not a slice: a slice of a 6 × 6 checker shows two
    columns of squares and the model drew five or six to a tile by guesswork.
    Three whole faces, one above the other, each framed by its joint, so the
    shapes on one tile can be counted.
  */
  if (motif && tile.printed) {
    const [tw, th] = sizeOf(size ?? product.size) ?? [W, H]
    const joint = 6
    const faceW = stripW - joint * 2
    const faceH = Math.round(faceW * (th / tw))
    const count = Math.max(1, Math.min(3, Math.floor((PX - joint) / (faceH + joint))))
    const oneFace = await sharp(image).removeAlpha().resize(faceW, faceH, { fit: 'fill' }).toBuffer()
    const grout = { r: 225, g: 225, b: 221 }
    const used = count * (faceH + joint) + joint
    const top0 = Math.floor((PX - used) / 2)
    const panel = await sharp({ create: { width: stripW, height: PX, channels: 3, background: '#ffffff' } })
      .composite([
        { input: await sharp({ create: { width: stripW, height: used, channels: 3, background: grout } }).png().toBuffer(), left: 0, top: top0 },
        ...Array.from({ length: count }, (_, k) => ({ input: oneFace, left: joint, top: top0 + joint + k * (faceH + joint) })),
      ]).png().toBuffer()
    const data = await sharp({ create: { width: PX, height: PX, channels: 3, background: '#ffffff' } })
      .composite([
        { input: await sharp(swatch).extract({ left: 0, top: 0, width: PX - stripW - 6, height: PX }).toBuffer(), left: 0, top: 0 },
        { input: panel, left: PX - stripW, top: 0 },
      ])
      .png().toBuffer()
    return { data, mime: 'image/png', label, drawn, laid, motif, as }
  }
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
  return { data, mime: 'image/png', label, drawn, laid, motif, piece, as }
}

/*
  A SAMPLE OF THE TILE AT ITS STATED SIZE, for the moodboard tray: the patch
  of the product exactly as the mockup will lay it — one tile (or one sheet)
  of `size`, from the same laidTile the layout and the composite use. What a
  salesperson puts on the tray is therefore what the room shows.
*/
const SAMPLES = new Map<string, { at: number; value: Promise<Buffer> }>()
export function tileSample(product: ApiProduct, size?: string): Promise<Buffer> {
  return memo(SAMPLES, `${faceId(product)}|${size ?? product.size}`, async () => {
    const { tile, as } = await laidTile(product, size, 1024)
    /* A photograph of tiles already laid is cut on its own joints; a single tile's joints are at its edges already. */
    const phase = tile.joints === false && (tile.widthMm > as.w * 1.5 || tile.heightMm > as.h * 1.5) ? jointPhase(tile, as.w, as.h) : { u0: 0, v0: 0 }
    const png = await tilePatch(tile, as.w, as.h, 512, phase.u0, phase.v0)
    return sharp(png).webp({ quality: 88 }).toBuffer()
  }, 64)
}

/*
  THE TILE LAYOUT, for a room the AI is to invent: floor, walls and feature
  wall laid from the board's tiles at their exact sizes. Surfaces follow the
  placements; a wall with no tile on the board is left as plain paint for the
  model to finish.
*/
export async function stageReference(
  placed: { surface: string; product: ApiProduct; size?: string }[],
  room: StageRoom = STAGE_ROOM,
): Promise<ReferenceImage> {
  const key = placed.map((p) => `${p.surface}:${faceId(p.product)}:${p.size ?? p.product.size}`).join('/') +
    `|${room.widthM}x${room.depthM}x${room.heightM}`
  return memo(STAGES, key, async () => {
    const data = await renderStage(await surfacesFor(placed), 1536, 1024, room)
    return { data: await toReferenceJpeg(data), mime: 'image/jpeg', label: 'room layout' }
  }, 8)
}
const STAGES = new Map<string, { at: number; value: Promise<ReferenceImage> }>()

/*
  The board's tiles as the room's surfaces. `facePx` is how large each tile's
  picture is kept: 768 for the layout the model is shown, more for the
  full-size layers the finished picture's detail is taken from (ai/tileLock.ts).
*/
export async function surfacesFor(
  placed: { surface: string; product: ApiProduct; size?: string }[],
  facePx = 768,
): Promise<StageSurfaces> {
  /*
    Every tile placed on a surface — and when there are several, laid TOGETHER:
    a mix, each in its turn, all sized to the first one's cell (ai/tileStage.ts).
  */
  const lay = async (surface: string): Promise<LaidTile | undefined> => {
    /* A tile laid "everywhere" is on the floor and on the walls. */
    const here = placed.filter((x) => x.surface === surface || (x.surface === 'Floor and walls' && (surface === 'Floor' || surface === 'Walls')))
    if (!here.length) return undefined
    const laid = await Promise.all(here.map((p) => laidTile(p.product, p.size, facePx)))
    if (laid.length === 1) return laid[0]!.tile
    /*
      The CELL is the largest single tile of the mix (its `as`, one tile — not
      a laid photograph's whole repeat). Each tile keeps its own true size, so
      a smaller one simply fills the cell with several of itself, as real
      mixed formats do.
    */
    const cellW = Math.max(...laid.map((l) => l.as.w)), cellH = Math.max(...laid.map((l) => l.as.h))
    return { ...laid[0]!.tile, widthMm: cellW, heightMm: cellH, mix: laid.map((l) => l.tile) }
  }
  const [floor, walls, feature, left, right, skirting, shower, splash] = await Promise.all([lay('Floor'), lay('Walls'), lay('Feature wall'), lay('Left wall'), lay('Right wall'), lay('Skirting'), lay('Shower walls'), lay('Backsplash')])
  return { floor, walls, feature, left, right, skirting, shower, splash }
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
