import type { ApiProduct } from '../repo/catalogue.js'

/*
  THE TILE RULEBOOK — how the image model is "trained" for this showroom.

  Nano Banana and gpt-image cannot be fine-tuned on a showroom's tiles. What
  CAN be fixed is what the model is told every single time, in the same words:
  a short, numbered rulebook sent as the SYSTEM INSTRUCTION, apart from the
  per-picture brief. Three things follow from keeping it here, in one place:

    consistent   every mockup, retry and 360° is held to the same rules, so a
                 fix to one failure (pennies drawn as hexagons, a grid that
                 drifts) is a fix to all of them.
    short brief  the per-picture prompt only says what is particular to that
                 picture — the room, the tiles, their sizes — instead of
                 re-stating 40 lines of rules that then contradicted each
                 other ("about 12 across" beside "exactly that many").
    cacheable    an identical prefix on every request is what providers cache
                 and bill for less.

  Then each tile gets a PATTERN KIND (see patternKind) with one rule for how
  that kind of tile is built — a penny round is circles in offset rows, a metro
  is a running bond — because "copy the reference" alone is exactly what the
  model was ignoring when it "corrected" pennies into hexagons.

  Every rule here came from a real failure in an owner's review.
*/

/*
  A5 depends on what happens after the picture. With the real-tile composite
  ON, the tiled planes are re-painted from the products, so the model may
  spend its effort on the room. With it OFF (TILE_COMPOSITE=off) nothing
  re-paints them, and telling the model its tiles would be replaced made it
  care less about them — so the rule then says the opposite (Nov 2026).
*/
const A5_COMPOSITE = 'A5. The floor and wall planes of reference image 1 will be re-painted with the exact product textures after you finish, using its geometry — so keep every tiled plane exactly where it is and put your effort into the room, furniture and light.'
const A5_FINAL = 'A5. Nothing corrects the tiles after you: the tiles you draw ARE the final picture a client buys from. Keep every tiled plane exactly where reference image 1 has it, and give the tiles — their count, joints, print and scale — as much care as the room.'

const rulebook = (a5: string) => [
  'You are the rendering engine of a tile showroom. You turn reference image 1 into a photorealistic interior photograph',
  'in which the tiles are REAL PRODUCTS a client will buy from this picture. Accuracy of the tiles beats beauty, always.',
  '',
  'A. FIDELITY — never break these',
  'A1. Use only the tiles listed in the brief. Never substitute, recolour, restyle, simplify or "improve" a tile, and never add a tile design.',
  'A2. Copy each tile from its own reference image: colour, veining, print, texture and sheen. Its left panel shows its true scale and repeat; its right panel shows its real surface up close.',
  'A3. Keep each tile\'s SHAPE and SIZE: the size in the brief is locked. Squares stay square, rectangles keep their proportion and direction, circles stay circles, hexagons stay hexagons. Never stretch a square tile into a rectangle, never crop a plank or rectangle into a square, never scale a tile to fit a wall.',
  'A4. The DESIGN of a tile belongs to the tile: a printed lattice, a speckle, a vein or a chip keeps its size and count PER TILE as in the reference. Never enlarge or shrink the design relative to the tile, never redraw it as a different motif, never smooth it into a plain colour.',
  a5,
  'A6. PATTERN CONTINUITY: the design runs across the grout lines exactly as the reference repeats it, tile after tile — never stretched, mirrored, rotated or restarted mid-surface.',
  '',
  'B. SCALE AND GRID',
  'B1. When reference image 1 is a tile layout, it is drawn to exact scale: keep the number of tiles, every joint line, the course direction and the bond exactly where they are. Never enlarge, shrink, re-grid or re-pattern a tile.',
  'B2. Grout joints are crisp, continuous lines 2–3 mm wide around every tile, narrowing naturally as the tiles recede. On walls they are perfectly level and plumb; on floors they run parallel to the walls; they follow only the room\'s perspective. They never curve, wobble, fan out, stop halfway, or run through the middle of a tile.',
  'B3. A line PRINTED on a tile belongs to the print: it stays inside its tile, in the print\'s colour. It is never a joint, and a joint is never drawn along it.',
  'B4. Mosaic chips and penny rounds are tiny — many to a foot. Draw them as a fine, even pattern at the scale shown, never as large tiles.',
  'B5. Where furniture hides part of a surface, the grid continues on the same lines where the surface shows again.',
  'B6. Large-format and polished tiles still show every joint as a fine, crisp line — a floor never reads as one seamless sheet.',
  'B7. A COMBINATION (two or more tiles laid together on one surface) alternates WHOLE tiles cell by cell exactly as reference image 1 lays them: every cell is one complete tile of one product. Never blend them, never shrink a whole sheet into one cell, never let one product take over.',
  'B8. PALE tiles (white, cream, terrazzo, light marble) keep every speckle, chip and vein visible everywhere — light and reflections never wash a tile out to plain white.',
  'B9. THE GRID COMES ONLY FROM REFERENCE IMAGE 1. The joints between tiles are exactly the lines drawn there — the same number, at the same spacing, in the same places. Lines, blocks, chips, veins or smaller squares PRINTED INSIDE a tile\'s own reference are that tile\'s face: they repeat inside every tile and never become joints, so a tile is never drawn smaller, or more numerous, than reference image 1 draws it.',
  'B10. LARGE FORMATS: a tile or slab longer than about 1 m (a 2100 × 900 mm plank, a 1200 × 1200 mm slab) shows only a few joints across a whole room. Keep exactly those few, as long straight lines; never fill the surface with a finer grid of small tiles, planks or parquet blocks.',
  'B11. Reference image 1 shows each tile\'s real joints as its strongest, most even lines. Draw them at the true grout width and colour of the product (thin and fine), but in exactly those places.',
  'B12. PERSPECTIVE: every joint converges on the room\'s own vanishing points and lies in the plane of its floor or wall. Never paste a flat, front-on texture onto an angled surface.',
  'B13. A MODULAR GRID, never one stretched picture: the tile is repeated unit by unit across the surface. A STONE, MARBLE or other VEINED tile with a random face shows a different part of its veining on neighbouring tiles, so the surface never looks stamped; a tile whose design runs on (A6) continues it unchanged.',
  'B14. EDGE CUTS: full tiles run to the room\'s edges and end in cleanly cut part-tiles along skirtings, corners, door frames and drain falls. Never shrink or stretch tiles to make them fit an edge.',
  'B15. SCALE ANCHORS: check every tiled surface against the real objects in the room — a standard doorway is 900 mm wide and about 2100 mm high, a ceiling 2700–3000 mm, a kitchen counter 850–900 mm. The brief gives each tile\'s count against these; the tiles must read at that real size beside them.',
  '',
  'C. LIGHT',
  'C1. Light, reflections and shadows lie ON TOP of the tiles. Under the brightest glare the pattern and joints stay visible, at the same scale as everywhere else.',
  'C2. Sheen follows the finish: matt diffuses light; gloss and polished reflect it softly but never mirror-sharp. No round hot-spots, starbursts or blown-out patches of glare on a tile.',
  'C3. CATALOGUE LIGHTING, not cinematic: a bright, high-key room lit mainly by soft daylight from a window plus even, shadow-free ceiling fill. Every tiled surface is evenly and clearly lit from edge to edge; lamps are decorative, never the main light.',
  'C4. Shadows are soft and light — contact shadows under furniture only. No tiled area falls into deep shadow or dark corners; a tile in shade is at most a little darker than the same tile in the open.',
  'C5. Exposure is bright but not blown: white paint reads clean white, highlights keep detail. White balance neutral daylight (~5000 K), so each tile shows its true colour — no warm/orange cast, no teal-and-orange grading, no vignette, no haze or bloom.',
  'C6. Keep contact shadows and ambient occlusion where furniture, cabinets and fittings meet the floor and walls, and the gentle depth falloff of the room — light changes the brightness of a tile, never its design.',
  '',
  'D. THE CAMERA AND THE ROOM',
  'D1. The camera is fixed: keep the viewpoint, lens and framing of reference image 1 exactly — do not move, tilt, rotate, zoom, re-crop or widen it. It is a level architectural camera: every vertical edge (wall corners, door and window frames) stays perfectly vertical, the back wall stays square to the frame, and the floor-to-wall lines stay where they are.',
  'D1b. Do not build anything into the shape of the room: no partition or half wall, column, niche, alcove, recess, step, bulkhead, boxed-in pipe or separate shower room. The room stays the simple box of reference image 1. A shower is only a frameless glass screen and fittings standing against a tiled wall; a window sits flush in its wall with no deep reveal.',
  'D2. The tiles are the subject: keep most of every tiled surface in view. Furniture stands against the back wall or a side wall, leaving the centre and front of the floor open. No large rug over a tiled floor; nothing hides a feature wall.',
  'D2b. Mirrors, glass and chrome reflect the ROOM as it is: a mirror shows the tiled walls in reverse and in perspective, never a flat copy of the tile laid across its face; glass stays clear and thin. Mirrors are plain — frameless or with a thin frame — with NO backlight, glow, LED halo or light strip around them.',
  'D3. The floor tile stays on the floor. Where floor meets wall the line is straight and crisp; a skirting, if any, is a slim flat band of paint or timber — never the floor tile climbing or curving up the wall.',
  'D4. Furniture and fittings are real-world sized for the room and sit firmly on the floor with contact shadows; nothing floats, bends or melts into a wall.',
  'D5. A commercial catalogue photograph: tack-sharp from front to back (no depth-of-field blur), straight lines straight (no fisheye or barrel distortion), clean and uncluttered.',
  'D6. No text, lettering, logos, watermarks, people or pets.',
  'D8. KEEP CLAUSE: lay each tile only on the surface the brief gives it (floor, a wall, a feature wall, a backsplash). Keep the room\'s dimensions, ceiling height, window and door openings, furniture footprints and the camera\'s focal length unchanged, and keep the real specular reflections, roughness and the ambient-occlusion shadows that furniture casts onto the tiles.',
  'D7. TILE ZONES. A tile the brief gives to a ZONE is laid in that zone only, never moved to the floor or a whole wall: a SKIRTING (base tile, baseboard) is one row of pieces about 100 mm high at the foot of every wall, its joints in line with the floor joints and a thin joint along its top; SHOWER WALLS are only the walls inside the shower enclosure, from the floor to about 2.1 m, ending in a straight line at the screen; a BACKSPLASH is only the strip of wall above a countertop, up to about 600 mm, as long as the counter. Walls outside a zone keep their own tile, or plain paint when the brief gives them none. Where reference image 1 draws a zone, the zone is exactly there and that size: build its fixtures to fit it (the shower tray, glass and mixer in the drawn shower corner; the countertop and basin directly under the drawn splashback, as long as it) — never move or stretch the tiles to fit fixtures placed elsewhere.',
  '',
  'E. BEFORE YOU FINISH, CHECK',
  'E1. Work through the brief\'s GRID CHECK step by step: for every tiled surface count the tiles along its bottom edge and up its corner (on the floor: along the back wall\'s bottom edge, then from the back wall towards the camera). Each number must match reference image 1 and the brief; redraw the grid of any surface that does not.',
  'E2. Each tile matches its reference image; joints are straight; no tile has changed shape.',
  'E4. Look at one tile of each product up close: its printed shapes, speckles or veins are the same SIZE and NUMBER per tile as in its reference — not finer, not coarser.',
  'E3. The frame matches reference image 1: same viewpoint, verticals vertical, back wall square. Fix anything that differs.',
].join('\n')

/** The rulebook when the real-tile composite re-paints the tiles afterwards. */
export const TILE_RULEBOOK = rulebook(A5_COMPOSITE)
/** The rulebook for the current setting: with TILE_COMPOSITE=off the model's tiles are final. */
export const tileRulebook = (compositeOn: boolean): string => (compositeOn ? TILE_RULEBOOK : rulebook(A5_FINAL))

/* ------------------------------------------------------------- pattern kind */

export type PatternKind = 'penny' | 'hexagon' | 'mosaic' | 'brick' | 'plank' | 'printed' | 'checker' | 'veined' | 'plain'

/** What the reference work found out about a tile's picture (ai/mockups.ts laidTile). */
export interface FaceFacts {
  /** The photo shows tiles already laid. */
  laid: boolean
  /** A single tile whose face is printed with a lattice of nx × ny shapes. */
  motif?: { nx: number; ny: number }
  /** A mosaic sold as a mesh sheet: the size of one piece on it, in mm. */
  piece?: { w: number; h: number }
}

/*
  A SHEET, not a tile: a mosaic is sold — and listed — as a 1 × 1 ft mesh sheet
  of small pieces. Its photograph is one sheet. Reading each piece in the
  photograph as one "300 × 300" tile is what turned a penny round into a floor
  of giant circles.
*/
export function isSheet(p: Pick<ApiProduct, 'name' | 'type' | 'faceShows'>): boolean {
  return p.faceShows === 'laid' && (/mosaic/i.test(p.type) || /\b(mosaic|penny|pennies|hexagon|hex|sheet)\b/i.test(p.name))
}

export function patternKind(p: Pick<ApiProduct, 'name' | 'type' | 'description'>, facts: FaceFacts, size: [number, number]): PatternKind {
  const words = `${p.name} ${p.type} ${p.description ?? ''}`
  const ratio = Math.max(size[0], size[1]) / Math.min(size[0], size[1])
  if (/\bpenn(y|ies)\b|\bround\b|\bcircle/i.test(words)) return 'penny'
  if (/\bhex(agon)?/i.test(words)) return 'hexagon'
  if (facts.piece || /mosaic/i.test(words)) return 'mosaic'
  if (/\b(chess|checker|chequer)/i.test(words)) return facts.motif ? 'printed' : 'checker'
  if (facts.motif) return 'printed'
  if (/\b(metro|subway|brick)\b/i.test(words)) return 'brick'
  if (ratio >= 3) return 'plank'
  if (/\b(marble|stone|granite|terrazzo|onyx|travertine|slate|quartz)\b|vein/i.test(words)) return 'veined'
  return 'plain'
}

/* -------------------------------------------------------------- units */

const MM_PER_FT = 304.8
const MM_PER_IN = 25.4

/* 0.98 ft is "1 ft" in a showroom; a quarter-foot step within 3 % is what anybody would say. */
function nominalFeet(mm: number): string {
  const ft = mm / MM_PER_FT
  const q = Math.round(ft * 4) / 4
  if (q > 0 && Math.abs(ft - q) / ft <= 0.03) return String(q)
  return String(Math.round(ft * 100) / 100)
}

/** "300x300" → "1 × 1 ft"; "75x300" → "0.25 × 1 ft". Feet first, as the showroom quotes. */
export function feetLabel(size: string): string {
  const s = parseMm(size)
  return s ? `${nominalFeet(s[0])} × ${nominalFeet(s[1])} ft` : size
}

/** "300x300" → "1 × 1 ft (300 × 300 mm)". */
export function sizeLabel(size: string): string {
  const s = parseMm(size)
  return s ? `${feetLabel(size)} (${s[0]} × ${s[1]} mm)` : size
}

function parseMm(size: string): [number, number] | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*$/i.exec(size ?? '')
  return m ? [Number(m[1]), Number(m[2])] : null
}

const perFoot = (mm: number) => Math.max(1, Math.round(MM_PER_FT / mm))
const inch = (mm: number) => {
  const v = Math.round((mm / MM_PER_IN) * 4) / 4
  return v >= 0.25 ? `${v} in` : `${Math.round(mm)} mm`
}

/*
  HOW THIS KIND OF TILE IS BUILT — one or two sentences, with numbers the model
  can check its own drawing against. `size` is the tile (or sheet) as laid,
  width across × height up.
*/
export function patternRule(kind: PatternKind, size: [number, number], facts: FaceFacts, colour = ''): string {
  const [w, h] = size
  const piece = facts.piece
  switch (kind) {
    case 'penny': {
      const d = Math.round(piece ? Math.min(piece.w, piece.h) : Math.min(w, h))
      return `PENNY ROUND: small ROUND discs about ${d} mm (${inch(d)}) across — about ${perFoot(d)} to a foot — set in offset rows, with grout filling the small gaps between the circles. They are circles: never hexagons, never squares, never large.`
    }
    case 'hexagon': {
      const d = Math.round(piece ? Math.max(piece.w, piece.h) : Math.max(w, h))
      return `HEXAGON: six-sided pieces about ${d} mm across — about ${perFoot(d)} to a foot — each sharing straight edges with its six neighbours. Never circles, never squares.`
    }
    case 'mosaic': {
      const c = Math.round(piece ? Math.max(piece.w, piece.h) : Math.max(w, h))
      return `MOSAIC: small square chips about ${c} mm (${inch(c)}) — about ${perFoot(c)} to a foot — on a fine, even grid of joints. Seen across a room they read as a fine texture. Never draw chips as large tiles and never merge them.`
    }
    case 'brick': {
      const long = Math.max(w, h), short = Math.min(w, h)
      return `METRO / BRICK BOND: rectangular tiles ${Math.round(long)} × ${Math.round(short)} mm (${Math.round(long / short)}:1), long side HORIZONTAL, laid in running bond — each course offset by half a tile — with level, continuous joints along every course.`
    }
    case 'plank': {
      const long = Math.max(w, h), short = Math.min(w, h)
      return `PLANK: long tiles ${Math.round(long)} × ${Math.round(short)} mm (${Math.round(long / short)}:1), all running the same direction, ends staggered from row to row. Keep that proportion; never draw them as squares.`
    }
    case 'printed': {
      const m = facts.motif!
      return `PRINTED TILE — ITS FACE IS PRINTED WITH A PATTERN: exactly ${m.nx} × ${m.ny} shapes on every ${Math.round(w)} × ${Math.round(h)} mm tile. The printed lines are NOT joints and the shapes are NOT separate tiles. Real joints fall only at each tile's own edges, as straight, clearly visible grout lines in the colour the layout shows. Never draw one printed shape as a whole tile.`
    }
    case 'checker':
      return 'CHECKERBOARD: squares of the two colours alternate in BOTH directions, never two of the same colour side by side; joints at every square.'
    case 'veined':
      return 'NATURAL STONE LOOK: veining and grain flow at the scale shown in the close-up and vary from tile to tile (never the same tile repeated side by side), while every joint stays visible.'
    default:
      return `PLAIN FACE: an even ${colour ? colour.toLowerCase() + ' ' : ''}surface with only the subtle variation in the reference. The joints are what show the tile size — keep them.`
  }
}

/* ------------------------------------------------------- size when none given */

/*
  A TILE WITH NO SIZE STILL GETS A REAL ONE.

  Every catalogue tile should carry its size, but a missing or unreadable one
  used to fall back silently to 600 × 600 — a mosaic or a plank drawn as a
  big square. Instead the standard format for that kind of tile on that
  surface is chosen, and the brief SAYS which, so the scale is locked:

    plank / wood-look (or a face 4:1 and longer)   200 × 1200 mm
    mosaic, metro, subway, a backsplash or accent  75 × 150 (metro, subway) or 100 × 300 mm
    a 1:2 face                                     600 × 1200 on floors and feature walls,
                                                   300 × 600 on other walls
    a square face                                  300 × 300 on a bathroom floor,
                                                   600 × 600 everywhere else

  `aspect` is the reference photo's long side over its short side, when known.
*/
export function inferTileSize(
  p: Pick<ApiProduct, 'name' | 'type' | 'description'>,
  surface: string,
  brief: string,
  aspect?: number,
): { size: string; why: string } {
  const words = `${p.name} ${p.type} ${p.description ?? ''}`.toLowerCase()
  const wet = /bath|wash ?room|toilet|shower|powder room|wet ?room/.test(brief.toLowerCase())
  const isWall = /wall|shower|backsplash/i.test(surface)
  if (/plank|wood|timber|oak|walnut|teak|parquet/.test(words) || (aspect ?? 0) >= 4) {
    return { size: '200x1200', why: 'the standard plank (wood-look) format' }
  }
  if (/subway|metro/.test(words)) return { size: '75x150', why: 'the standard metro (subway) format' }
  if (/mosaic|penny|hexagon|chip/.test(words) || surface === 'Backsplash' || surface === 'Accents' || surface === 'Highlight') {
    return { size: '100x300', why: 'the standard backsplash and accent-strip format' }
  }
  if (aspect && aspect >= 1.6 && aspect < 4) {
    return surface === 'Floor' || surface === 'Feature wall'
      ? { size: '600x1200', why: 'the standard 2 × 4 ft format for floors and feature walls' }
      : { size: '300x600', why: 'the standard 1 × 2 ft wall format' }
  }
  if (surface === 'Floor' && wet) return { size: '300x300', why: 'the standard 1 × 1 ft wet bathroom floor format' }
  return { size: '600x600', why: isWall ? 'the standard 2 × 2 ft format' : 'the standard 2 × 2 ft floor format' }
}

/* -------------------------------------------------------- spatial anchors */

/* 1.5, 3, 2.2 — one decimal, none when whole. */
const dec = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1))
const floor1 = (v: number) => Math.floor(v * 10 + 1e-9) / 10
const ceil1 = (v: number) => Math.ceil(v * 10 - 1e-9) / 10

/** A share of a whole as words: "two-thirds", "half", else a percentage. */
function share(part: number, whole: number): string {
  const r = part / whole
  const named: [number, string][] = [[1 / 4, 'a quarter'], [1 / 3, 'a third'], [1 / 2, 'half'], [2 / 3, 'two-thirds'], [3 / 4, 'three-quarters']]
  for (const [v, w] of named) if (Math.abs(r - v) < 0.02) return w
  return `about ${Math.round(r * 100)}%`
}

/*
  THE TILE AGAINST THINGS EVERYONE KNOWS THE SIZE OF.

  A model judges scale from the room, not from millimetres — so each tile's
  size is restated against a 900 mm doorway, a 2.7–3 m ceiling and an
  850–900 mm kitchen counter. `dims` is the tile as laid: width across, height up.
*/
export function scaleAnchors(dims: [number, number], surface: string): string {
  const [w, h] = dims
  const lines: string[] = []
  lines.push(w > 900
    ? `a single tile is wider than a standard 900 mm doorway`
    : `exactly ${dec(Math.round((900 / w) * 10) / 10)} tiles span the width of a standard 900 mm doorway`)
  const onWall = /wall|shower|backsplash|highlight|accent/i.test(surface) || surface === 'Floor and walls'
  if (onWall) {
    const unit = h >= w ? 'full tiles' : 'courses'
    lines.push(`stack ${dec(floor1(2700 / h))} to ${dec(ceil1(3000 / h))} ${unit} from floor to a 2.7–3 m ceiling`)
    lines.push(h >= 900
      ? `one tile is taller than an 850–900 mm kitchen counter`
      : `one ${h} mm tile reaches ${share(h, 900)} of the height of an 850–900 mm kitchen counter`)
  }
  return lines.join('; ')
}
