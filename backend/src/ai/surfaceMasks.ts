import sharp from 'sharp'

/*
  WHAT IS FLOOR, WHAT IS WALL, AND WHAT STANDS IN FRONT OF THEM — asked of a
  vision model, not guessed from colour.

  Tile compositing (ai/tileComposite.ts) repaints the tiled surfaces of an AI
  picture with the exact tiles. Guessing what is furniture from colour failed
  in practice: a beige bedsheet passed for a beige tile and was tiled over. A
  vision model that segments the picture does not confuse the two.

  One request to a cheap Gemini model (VISION_MASK_MODEL, default
  gemini-3.5-flash; about a cent): it returns, per thing it finds, a box and a
  mask inside that box. The masks are assembled into one label per pixel:

    1  floor           the visible floor surface
    2  wall            visible wall surface (tiled or painted)
    3  object          anything in front of, or set into, those surfaces:
                       furniture, bedding, rugs, windows and their frames,
                       doors, art, lamps, plants, skirting, curtains
    0  unknown         ceiling, or nothing found

  Objects win where they overlap a surface. Fails soft: null on any problem,
  and the caller then leaves the picture as drawn.
*/

export interface SurfaceMasks {
  width: number
  height: number
  /** One byte a pixel: 0 unknown · 1 floor · 3 object · 10+ a wall, each wall its own number. */
  label: Uint8Array
  /** What came back, for the log. */
  found: string[]
  /*
    WHAT KIND OF OBJECT each object pixel is (where label is 3):
      1 SOLID      vanity, toilet, sofa, bed — never painted inside.
      2 PROTECTED  mirrors, glass, windows, doors, screens and chrome fittings —
                   never painted, with a wide margin: a mirror REFLECTS the
                   tiled walls, so to any "does this look like wall?" test its
                   inside does, and it was tiled over (Nov 2026).
      3 SPARSE     plants, chair frames, racks — the only objects whose
                   see-through gaps may show the true tile behind them.
      4 TRANSPARENT a glass screen, panel, partition or door: the WALL behind it
                   takes the true tile and the glass's own reflections are put
                   back on top; its edges and frame stay protected. (Protected
                   whole, it kept the AI's own tiles behind the glass beside
                   the true ones around it — a visible ghost.) Filled FIRST,
                   so a towel or rack seen through the glass keeps its own class.
  */
  classes: Uint8Array
  /** Tokens this call was billed for (output includes any thinking), for the cost report. */
  usage?: { input: number; output: number }
  /** Milliseconds: the request (upload, the model's work, download) and the parse (JSON to pixel masks). */
  ms?: { request: number; parse: number }
  /** The mask model asked. */
  model?: string
}

export const OBJECT_SOLID = 1, OBJECT_PROTECTED = 2, OBJECT_SPARSE = 3, OBJECT_TRANSPARENT = 4
export function objectClass(label: string): number {
  const l = label.toLowerCase()
  if (/\b(glass|glazed)\b.*\b(screen|panel|partition|door|wall|enclosure|divider|pane)\b|\bshower (screen|enclosure|glass|partition)\b|^glass$/.test(l)
    && !/frame|hinge|handle|channel|rail|vase|bottle|jar|cup|shelf/.test(l)) return OBJECT_TRANSPARENT
  /* Furniture named after the TV or a plant is still furniture: a TV unit, a planter. */
  if (/\btv (unit|console|stand|cabinet|table)\b|\bplanters?\b/.test(l)) return OBJECT_SOLID
  if (/mirror|glass|window|door|screen|\btv\b|television|monitor|tap|faucet|mixer|shower|flush|rail|chrome|light|lamp|sconce|switch|socket|handle|knob|frame|reflect|pipe|hook|holder|soap/.test(l)) return OBJECT_PROTECTED
  if (/plant|tree|foliage|leaf|leaves|flower|chair|stool|rack|ladder|stand|easel/.test(l)) return OBJECT_SPARSE
  return OBJECT_SOLID
}

const PROMPT = [
  'Give segmentation masks for this interior photograph.',
  'Output a JSON list. Each entry has "label" and "polygon" (always a polygon — never "box_2d" or boxes): the outline of that region as a list of [y, x]',
  'points normalised to 0-1000, following its edges closely (up to 40 points; more for complex shapes).',
  'Use the label "floor" for the visible floor surface (one entry), and label each wall separately: "left wall",',
  '"back wall", "right wall" — one entry per flat wall plane, split exactly at the vertical corner where two walls',
  'meet, never one entry covering two walls.',
  'Each wall entry covers that WHOLE wall plane: from its corner to the picture edge or the next corner, and from the floor line',
  'to the ceiling line — a simple four-sided outline (4 to 6 points) drawn straight through everything on or in front of it.',
  'Never cut a wall around a window, door or object, and never give a wall as a thin strip or a diagonal wedge: the window,',
  'door and every object get their OWN entries on top of the wall.',
  'Then for EVERY object in front of or set into the floor or walls give its own entry labelled with what it is:',
  'tv, tv unit, speaker, sofa, armchair, chair, table, side table, bed, bedding, pillow, cushion, rug, nightstand, lamp, plant, pot, planter,',
  'artwork, picture frame, mirror, window, window frame, radiator,',
  'door, curtain, skirting, shelf, wardrobe, basket, books, vase, bathtub, vanity, basin, toilet, tap, towel, towel rail,',
  'and EVERY fitting fixed to a wall, however small or thin, each with its own entry: shower head, shower riser rail and mixer, flush plate,',
  'switch, socket, hook, soap dish, toilet-roll holder, light fitting, pipe — outline them tightly, including dark ones on dark tiles,',
  'glass shower screen, glass panel, and anything else standing there. Give a glass screen or panel ONE entry for its glass and',
  'a SEPARATE entry for its frame, channel or hinges, and give every object seen THROUGH the glass its own entry too.',
  'Anything that is NOT the flat floor or one of the main flat wall planes is an object too, with its own entry: a partition or half wall,',
  'a column, a niche or recess, a shower cubicle, a boxed-in section, and the inside faces (reveals) of a window or door opening.',
  'Every object outline follows that object\'s WHOLE silhouette closely — all of it, every arm, leg, cushion and the pot under a plant —',
  'with enough points for its shape; never a rough triangle or box that leaves part of the object out or takes in much of the wall or floor around it.',
  'Do not include the ceiling. Do not merge objects into the floor or wall masks.',
].join(' ')

/*
  How hard the vision model thinks about the outlines — VISION_MASK_THINKING,
  'low' by default. Measured on the same bathroom (Nov 2026): its own default
  took 13.0 s, 'low' 5.1 s, and 'low' found the same mirror, glass screen,
  shower set, flush plate and tap with as much protected area. 'default' sends
  nothing and lets the model choose.
*/
const maskThinking = () => { const v = process.env.VISION_MASK_THINKING?.trim().toLowerCase() || 'low'; return v === 'default' ? null : v }

/*
  ONE RETRY FOR AN UNUSABLE ANSWER. The vision model now and then answers in
  another format (boxes, "box_2d", instead of the outlines asked for) or with
  no floor or wall at all (Nov 2026 benchmark). Such an answer is not masks:
  it used to pass as empty ones and the whole composite failed later, after a
  second full round. It is retried here, once, at once; the tokens of both
  calls are counted.
*/
export async function surfaceMasks(picture: Buffer): Promise<SurfaceMasks | null> {
  const first = await askMasks(picture)
  if (first === 'unusable') {
    console.warn('  masks    : answer had no floor or wall outlines — asking once more')
    const again = await askMasks(picture)
    return again === 'unusable' ? null : again
  }
  return first
}

/* "floor", "wooden floor"; "wall", "back wall", "left wall" — but not "wall art" or "wall lamp": 1 floor, 2 wall, 3 an object. */
export function labelKind(l: string): 1 | 2 | 3 {
  return /\bfloor(ing)?\b/i.test(l) && !/\b(lamp|rug|mat|cushion)\b/i.test(l) ? 1
    : /\bwalls?\b/i.test(l) && !/\bwall\s+(art|lamp|light|sconce|shelf|clock|mirror|hanging|panel)/i.test(l)
      /* A partition, half wall or shower wall is something built INTO the room, not one of its planes. */
      && !/\b(partition|half|shower|niche|knee|dwarf|glass)\b/i.test(l) ? 2 : 3
}
/** How a label was read, by name — for the history: floor, wall, or the object class it was given. */
export function labelKindName(l: string): string {
  const k = labelKind(l)
  return k === 1 ? 'floor' : k === 2 ? 'wall' : ['', 'solid', 'protected', 'sparse', 'transparent'][objectClass(l)] ?? 'solid'
}

async function askMasks(picture: Buffer): Promise<SurfaceMasks | null | 'unusable'> {
  const key = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim()
  if (!key) return null
  const model = process.env.VISION_MASK_MODEL?.trim() || 'gemini-3.5-flash'
  try {
    const meta = await sharp(picture).metadata()
    const W = meta.width!, H = meta.height!
    /* Sent at about 1024 px: masks are coarse anyway, and it keeps the request small. */
    const small = await sharp(picture).resize(1024, 1024, { fit: 'inside' }).jpeg({ quality: 88 }).toBuffer()
    const body = {
      contents: [{ role: 'user', parts: [{ inline_data: { mime_type: 'image/jpeg', data: small.toString('base64') } }, { text: PROMPT }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.2, ...(maskThinking() ? { thinkingConfig: { thinkingLevel: maskThinking() } } : {}) },
    }
    const tReq = Date.now()
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(150_000),
    })
    if (!res.ok) { console.warn(`  masks    : ${model} answered ${res.status}`); return null }
    const json = await res.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } }
    const requestMs = Date.now() - tReq
    const tParse = Date.now()
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
    const parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')) as { polygon?: number[][]; box_2d?: number[]; label?: string }[]
    if (!Array.isArray(parsed)) return 'unusable'
    /* A box (ymin, xmin, ymax, xmax) where an outline was asked for: kept as its four corners. */
    const list = parsed.map((e) => (!Array.isArray(e.polygon) && Array.isArray(e.box_2d) && e.box_2d.length === 4
      ? { ...e, polygon: [[e.box_2d[0]!, e.box_2d[1]!], [e.box_2d[0]!, e.box_2d[3]!], [e.box_2d[2]!, e.box_2d[3]!], [e.box_2d[2]!, e.box_2d[1]!]] }
      : e))
    const surfaces = list.filter((e) => Array.isArray(e.polygon) && e.polygon.length >= 3 && /\b(floor|wall)/i.test(e.label ?? '')).length
    if (surfaces < 2) return 'unusable'

    const label = new Uint8Array(W * H)
    const classes = new Uint8Array(W * H)
    const found: string[] = []
    /* Surfaces first, objects over them. */
    /* "floor", "wooden floor"; "wall", "back wall", "left wall" — but not "wall art" or "wall lamp". */
    const kind = labelKind
    /* Glass first, then solid, sparse, and PROTECTED last — a mirror wins its pixels; a towel behind glass keeps its own. */
    const rank = (l: string) => (kind(l) !== 3 ? 0 : [0, 1, 3, 2, 0.5][objectClass(l)]!)
    let nextWall = 10
    const ordered = [...list].filter((e) => Array.isArray(e.polygon) && e.polygon.length >= 3 && e.label)
      /* Surfaces first, then objects — solid, sparse, and PROTECTED last, so a mirror always wins its pixels. */
      .sort((a, b) => kind(a.label!) - kind(b.label!) || rank(a.label!) - rank(b.label!))
    for (const e of ordered) {
      const pts = e.polygon!.filter((p) => Array.isArray(p) && p.length >= 2)
        .map(([y, x]) => [(Math.max(0, Math.min(1000, x!)) / 1000) * W, (Math.max(0, Math.min(1000, y!)) / 1000) * H] as const)
      if (pts.length < 3) continue
      const kk = kind(e.label!)
      /* Each wall its own number (10, 11, …), so the corner between two walls can be checked. */
      const k = kk === 2 ? Math.min(250, nextWall++) : kk
      found.push(e.label!)
      fillPolygon(label, W, H, pts, k)
      if (k === 3) fillPolygon(classes, W, H, pts, objectClass(e.label!))
    }
    return { width: W, height: H, label, found, classes, model, ms: { request: requestMs, parse: Date.now() - tParse }, usage: { input: json.usageMetadata?.promptTokenCount ?? 0, output: (json.usageMetadata?.candidatesTokenCount ?? 0) + (json.usageMetadata?.thoughtsTokenCount ?? 0) } }
  } catch (err) {
    console.warn(`  masks    : skipped — ${(err as Error).message.split('\n')[0]}`)
    return null
  }
}

/* Even-odd scanline fill of one polygon; later fills overwrite earlier ones. */
function fillPolygon(label: Uint8Array, W: number, H: number, pts: readonly (readonly [number, number])[], k: number) {
  let ymin = H, ymax = 0
  for (const [, y] of pts) { ymin = Math.min(ymin, y); ymax = Math.max(ymax, y) }
  for (let y = Math.max(0, Math.floor(ymin)); y <= Math.min(H - 1, Math.ceil(ymax)); y++) {
    const yc = y + 0.5
    const xs: number[] = []
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i]!, [x2, y2] = pts[(i + 1) % pts.length]!
      if ((y1 <= yc && y2 > yc) || (y2 <= yc && y1 > yc)) xs.push(x1 + ((yc - y1) / (y2 - y1)) * (x2 - x1))
    }
    xs.sort((a, b) => a - b)
    for (let j = 0; j + 1 < xs.length; j += 2) {
      const a = Math.max(0, Math.ceil(xs[j]! - 0.5)), b = Math.min(W - 1, Math.floor(xs[j + 1]! - 0.5))
      for (let x = a; x <= b; x++) label[y * W + x] = k
    }
  }
}
