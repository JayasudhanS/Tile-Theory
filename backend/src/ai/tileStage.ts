import sharp from 'sharp'

/*
  THE TILES, LAID BEFORE THE AI SEES THEM.

  An image model cannot be trained on a showroom's tiles — OpenAI offers no
  fine-tuning for its image models — and it does not measure. Told "600 × 600
  mm" it draws whatever grid looks pleasant; shown one isolated tile face it
  redraws the spots and veining from memory. The owners' reviews said exactly
  that: a 600 mm tile and a 400 mm tile came back the same size, and the
  tiles' own texture spots were not reproduced.

  So the two things the model gets wrong are settled BEFORE it is asked:

    the stage    the room drawn here, in perspective, with every surface laid
                 from the tile's real image at its exact size in millimetres —
                 joints, courses and every spot on every tile already in place.
                 It goes to the model as reference image 1, and the brief says
                 to keep it and only add furniture, light and styling. That is
                 the job these models do best (an edit of the first reference
                 image keeps its finest detail), instead of the job they do
                 worst (inventing a grid and a texture to match a description).

    a swatch     for each tile, a 2.4 m patch laid at true scale — 4 × 4 of a
                 600 mm tile, 6 × 6 of a 400 mm one — so the model sees how its
                 pattern repeats across a floor, at a resolution where the spots
                 are spots, rather than one square it has to extrapolate from.

  Nothing here is a 3D engine: it is a ray cast per pixel against five
  planes, which is all a rectangular room is, rendered at twice the size and
  scaled down so a 2 mm joint stays a clean line far from the camera.
*/

export interface Face {
  /** RGB, 3 channels. */
  data: Buffer
  width: number
  height: number
}

export interface LaidTile {
  face: Face
  /** Size between joints as laid, in mm: width across, height up (or depth, on a floor). */
  widthMm: number
  heightMm: number
  /*
    False when the face is a photograph of tiles ALREADY LAID — hexagons,
    diamonds, a motif grid — whose joints are in the picture. Drawing a second
    grid of joints over it would bury the real shapes, so none is drawn.
  */
  joints?: boolean
  /*
    True when ONE tile's face is printed with a pattern of its own (a checker,
    a diamond lattice). Its printed lines and its real joints look alike, so
    the joints are drawn wide and in a light grout that differs from the print.
  */
  printed?: boolean
  /*
    TWO OR MORE TILES LAID TOGETHER on one surface ("the floor use both the
    combination"): each cell of the grid takes the next tile in turn — a
    checkerboard for two, a diagonal run for three. The CELL is this tile's
    widthMm × heightMm (the largest single tile of the mix); every tile in the
    mix keeps its OWN true size and face, and is sampled where it lies — so a
    cell shows one real terracotta tile, not a whole photograph of 64 of them
    shrunk into it (the Nov 2026 living-room fault).
  */
  mix?: LaidTile[]
}

/* The tile that lies at (u, v) metres — itself, or its turn in a mix. */
export function cellTile(tile: LaidTile, u: number, v: number): LaidTile {
  const n = tile.mix?.length ?? 0
  if (n < 2) return tile
  const ix = Math.floor((u * 1000) / tile.widthMm), iy = Math.floor((v * 1000) / tile.heightMm)
  return tile.mix![(((ix + iy) % n) + n) % n]!
}

export const sizeOf = (size: string): [number, number] | null => {
  const m = /^\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*$/i.exec(size)
  if (!m) return null
  const w = Number(m[1])
  const h = Number(m[2])
  return w > 0 && h > 0 ? [w, h] : null
}

/*
  The tile's face, shaped like the tile. A 600 × 1200 photograph is already
  that shape; a square texture used for a plank is stretched to it, which is
  the honest reading of "this is what one tile looks like".
*/
export async function loadFace(image: Buffer, widthMm: number, heightMm: number, long = 768): Promise<Face> {
  const w = widthMm >= heightMm ? long : Math.max(16, Math.round((long * widthMm) / heightMm))
  const h = heightMm >= widthMm ? long : Math.max(16, Math.round((long * heightMm) / widthMm))
  const { data, info } = await sharp(image).removeAlpha().resize(w, h, { fit: 'fill' }).raw()
    .toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

/*
  IS THIS PHOTOGRAPH ONE TILE, OR A SURFACE OF THEM?

  A tile is often photographed already laid — a wall of hexagons, a floor of
  patterned squares. Treated as ONE tile, that photo was laid again in its own
  square grid at the tile's size, so the model was shown a grid of little
  pictures of grids and could not tell what the tile was.

  The repeat is found by autocorrelation of the picture's edges (joints and
  pattern edges are what repeat): along each axis, the shortest shift that
  makes the picture line up with itself almost as well as the best shift
  does. Two or more whole repeats each way, both clearly periodic, means a
  laid surface; one tile with veining does not line up with itself and is
  left as the single face it is.
*/
export interface Repeat {
  /** Repeat length in source pixels, across and down. */
  px: number
  py: number
  /** How many whole repeats fit, across and down. */
  nx: number
  ny: number
}

export async function findRepeat(image: Buffer): Promise<Repeat | null> {
  const meta = await sharp(image).metadata()
  const SW = meta.width ?? 0
  const SH = meta.height ?? 0
  if (!SW || !SH) return null
  const scale = Math.min(1, 384 / Math.max(SW, SH))
  const { data, info } = await sharp(image).removeAlpha().greyscale()
    .resize(Math.max(16, Math.round(SW * scale)), Math.max(16, Math.round(SH * scale)), { fit: 'fill' })
    .raw().toBuffer({ resolveWithObject: true })
  const W = info.width
  const H = info.height
  /*
    Edges, one map per direction, means removed. Across, only the change from
    left to right counts (vertical joints); down, only the change from top to
    bottom. A vertical joint is the same at every height, so measured in both
    directions it would line up with itself at ANY vertical shift.
  */
  const gx = new Float32Array(W * H)
  const gy = new Float32Array(W * H)
  let mx = 0, my = 0
  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      const i = y * W + x
      gx[i] = Math.abs(data[i + 1]! - data[i]!)
      gy[i] = Math.abs(data[i + W]! - data[i]!)
      mx += gx[i]!; my += gy[i]!
    }
  }
  mx /= W * H; my /= W * H
  for (let i = 0; i < gx.length; i++) { gx[i] = gx[i]! - mx; gy[i] = gy[i]! - my }

  const along = (horizontal: boolean): { lag: number; strength: number } | null => {
    const n = horizontal ? W : H
    const m = horizontal ? H : W
    const at = (a: number, b: number) => (horizontal ? gx[b * W + a]! : gy[a * W + b]!)
    const corr = (lag: number) => {
      let s = 0, s0 = 0, s1 = 0
      for (let b = 0; b < m; b++) {
        for (let a = 0; a + lag < n; a++) {
          const u = at(a, b), v = at(a + lag, b)
          s += u * v; s0 += u * u; s1 += v * v
        }
      }
      return s / Math.sqrt(Math.max(1e-9, s0 * s1))
    }
    const min = Math.max(6, Math.floor(n / 16))
    const max = Math.floor(n / 2)
    if (max <= min + 2) return null
    const r: number[] = []
    for (let lag = 0; lag <= max; lag++) r.push(lag < min - 1 ? 0 : corr(lag))
    let best = 0
    for (let lag = min; lag < max; lag++) best = Math.max(best, r[lag]!)
    if (best < 0.3) return null
    for (let lag = min; lag < max; lag++) {
      if (r[lag]! >= r[lag - 1]! && r[lag]! >= r[lag + 1]! && r[lag]! >= 0.8 * best) return { lag, strength: r[lag]! }
    }
    return null
  }

  const ax = along(true)
  const ay = along(false)
  if (!ax || !ay) return null
  const px = ax.lag / scale
  const py = ay.lag / scale
  const nx = Math.floor(SW / px)
  const ny = Math.floor(SH / py)
  if (nx < 2 || ny < 2) return null
  return { px, py, nx, ny }
}

/*
  The joint colour: a shade darker than the tile, or lighter on a dark tile.
  A tile of strong contrast (black and white squares, a dark print on a pale
  ground) has an average that sits between its own colours, so a joint in
  that shade disappears into the pattern: it gets a light neutral grout, a
  step brighter than its lightest part, which reads against both.
*/
function spread(face: Face): { p10: number; p90: number } {
  const lums: number[] = []
  const n = face.width * face.height
  for (let i = 0; i < n; i += 7) lums.push(0.2126 * face.data[i * 3]! + 0.7152 * face.data[i * 3 + 1]! + 0.0722 * face.data[i * 3 + 2]!)
  lums.sort((p, q) => p - q)
  return { p10: lums[Math.floor(lums.length * 0.1)]! / 255, p90: lums[Math.floor(lums.length * 0.9)]! / 255 }
}
/* Strong light-and-dark contrast inside one tile: a normal joint vanishes into it. */
const contrasty = (face: Face) => { const { p10, p90 } = spread(face); return p90 - p10 > 0.45 }

function groutFor(face: Face, printed = false): [number, number, number] {
  let r = 0, g = 0, b = 0
  const n = face.width * face.height
  for (let i = 0; i < n; i++) {
    r += face.data[i * 3]!; g += face.data[i * 3 + 1]!; b += face.data[i * 3 + 2]!
  }
  const { p90 } = spread(face)
  if (printed || contrasty(face)) {
    const v = Math.round(255 * Math.min(0.86, p90 + 0.14))
    return [v, v, Math.max(0, v - 4)]
  }
  r /= n; g /= n; b /= n
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  const k = lum < 0.35 ? 1.35 : 0.8
  return [Math.min(255, r * k), Math.min(255, g * k), Math.min(255, b * k)]
}

/*
  JOINTS THE MODEL CAN COUNT. In the pictures the image model is shown — the
  room layout and each tile's swatch — a tile's real joints must be its
  strongest lines. A joint a shade darker than the tile vanished among the
  lines PRINTED inside a face — a stone printed as small squares, an oak slab
  printed as wood blocks — and the model drew those printed lines as the
  joints: 6-inch tiles on a 1 ft wall, a 7 × 3 ft slab turned into parquet
  (Nov 2026). So any face with inner texture gets a joint held a little wider,
  in a grout that stands apart from it: light on a darker tile, dark on a pale
  one. A plain face keeps its quiet joint. The real-tile composite
  (renderLayers) and the tray samples (tilePatch) keep the product's own grout.
*/
const BUSY = new WeakMap<Face, number>()
/** Mean brightness gradient inside a face, 0–255 per sample: how much printed line and texture it carries. */
export function faceBusyness(face: Face): number {
  const known = BUSY.get(face)
  if (known !== undefined) return known
  const W = face.width, H = face.height, d = face.data
  const L = (x: number, y: number) => { const i = (y * W + x) * 3; return 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]! }
  let g = 0, n = 0
  for (let y = 1; y < H - 1; y += 2) for (let x = 1; x < W - 1; x += 2) { g += Math.hypot(L(x + 1, y) - L(x - 1, y), L(x, y + 1) - L(x, y - 1)); n++ }
  const v = n ? g / n : 0
  BUSY.set(face, v)
  return v
}
/** Above this a face has inner lines a quiet joint gets lost among (g-1 stone 12.5, oak slab 12.0; white gloss 1.6). */
const BUSY_FACE = 6

export function modelJoint(t: Pick<LaidTile, 'face' | 'printed' | 'joints'>): { grout: [number, number, number]; bold: boolean } {
  if (t.printed || contrasty(t.face)) return { grout: groutFor(t.face, t.printed), bold: t.joints !== false }
  if (faceBusyness(t.face) < BUSY_FACE) return { grout: groutFor(t.face), bold: false }
  const { p10, p90 } = spread(t.face)
  let s = 0
  const n = t.face.width * t.face.height
  for (let i = 0; i < n; i += 5) s += 0.2126 * t.face.data[i * 3]! + 0.7152 * t.face.data[i * 3 + 1]! + 0.0722 * t.face.data[i * 3 + 2]!
  const mean = s / Math.ceil(n / 5) / 255
  const v = Math.round(255 * (mean < 0.55 ? Math.min(0.92, p90 + 0.2) : Math.max(0.1, p10 - 0.22)))
  return { grout: [v, v, Math.max(0, v - 4)], bold: t.joints !== false }
}

const JOINT_MM = 2
/* The least width a joint is drawn at in a picture, in samples (two to an output pixel). */
const JOINT_SAMPLES = 2.4

/* One point of a laid surface: (u, v) in metres from the corner the laying starts at. */
function sampleLaid(tile: LaidTile, grout: [number, number, number], u: number, v: number, out: number[], face: Face = tile.face, minJointMm = 0) {
  const um = u * 1000
  const vm = v * 1000
  const fu = ((um % tile.widthMm) + tile.widthMm) % tile.widthMm
  const fv = ((vm % tile.heightMm) + tile.heightMm) % tile.heightMm
  const half = Math.max(JOINT_MM, minJointMm) / 2
  if (tile.joints !== false && (fu < half || fu > tile.widthMm - half || fv < half || fv > tile.heightMm - half)) {
    out[0] = grout[0]; out[1] = grout[1]; out[2] = grout[2]
    return
  }
  /* Bilinear, face top at the tile's top. Written out flat: this runs six
     million times a picture. */
  const fw = face.width
  const d = face.data
  const x = (fu / tile.widthMm) * (fw - 1)
  const y = (1 - fv / tile.heightMm) * (face.height - 1)
  const x0 = x | 0, y0 = y | 0
  const x1 = x0 + 1 < fw ? x0 + 1 : x0
  const y1 = y0 + 1 < face.height ? y0 + 1 : y0
  const ax = x - x0, ay = y - y0
  const a = (y0 * fw + x0) * 3, b = (y0 * fw + x1) * 3, c2 = (y1 * fw + x0) * 3, e = (y1 * fw + x1) * 3
  const w00 = (1 - ax) * (1 - ay), w01 = ax * (1 - ay), w10 = (1 - ax) * ay, w11 = ax * ay
  out[0] = d[a]! * w00 + d[b]! * w01 + d[c2]! * w10 + d[e]! * w11
  out[1] = d[a + 1]! * w00 + d[b + 1]! * w01 + d[c2 + 1]! * w10 + d[e + 1]! * w11
  out[2] = d[a + 2]! * w00 + d[b + 2]! * w01 + d[c2 + 2]! * w10 + d[e + 2]! * w11
}

/* ---------------------------------------------------------------- swatch */

/*
  A 2.4 m square of the tile laid flat — or twice the tile's long side, for a
  slab — straight on, with its joints. The whole point is the repeat: a client
  judges a floor by how the spots fall across many tiles, not across one.
*/
/*
  A PATCH OF EXACTLY wMm × hMm of the tile as laid — the same sampler the room
  layout uses, so a sample drawn with this is the tile the mockup will show.
  A "1 × 1 ft" sample of a laid photograph is one tile of it, not the whole
  photograph of sixty-four.
*/
export async function tilePatch(tile: LaidTile, wMm: number, hMm: number, pxLong = 512, u0Mm = 0, v0Mm = 0): Promise<Buffer> {
  const pw = wMm >= hMm ? pxLong : Math.max(16, Math.round((pxLong * wMm) / hMm))
  const ph = hMm >= wMm ? pxLong : Math.max(16, Math.round((pxLong * hMm) / wMm))
  const grout = groutFor(tile.face, tile.printed)
  const minJoint = tile.printed || contrasty(tile.face) ? 2 * (wMm / pw) : 0
  const out = Buffer.alloc(pw * ph * 3)
  const rgb = [0, 0, 0]
  for (let j = 0; j < ph; j++) {
    for (let i = 0; i < pw; i++) {
      /* v counts up the tile, as sampleLaid expects; rows run down the picture. */
      sampleLaid(tile, grout, (u0Mm + ((i + 0.5) / pw) * wMm) / 1000, (v0Mm + (1 - (j + 0.5) / ph) * hMm) / 1000, rgb, tile.face, minJoint)
      const o = (j * pw + i) * 3
      out[o] = rgb[0]!; out[o + 1] = rgb[1]!; out[o + 2] = rgb[2]!
    }
  }
  return sharp(out, { raw: { width: pw, height: ph, channels: 3 } }).png().toBuffer()
}

/*
  WHERE THE JOINTS ARE in a photograph of tiles already laid: the offset, in
  mm of the laid surface, of the first joint across and down. A photograph
  rarely starts exactly on a joint, so a one-tile sample cut from (0, 0) showed
  half of two bricks. Joints are where brightness changes along a whole line,
  repeating once a tile: the offset whose lines change most is the joint.
  Across is read inside ONE course, so a running bond's half-brick shift does
  not blur it.
*/
export function jointPhase(tile: LaidTile, unitW: number, unitH: number): { u0: number; v0: number } {
  const { data, width: w, height: h } = tile.face
  const L = (x: number, y: number) => { const i = (y * w + x) * 3; return 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]! }
  const py = Math.max(2, Math.round((h * unitH) / tile.heightMm)), pxp = Math.max(2, Math.round((w * unitW) / tile.widthMm))
  const rows = new Float32Array(h)
  for (let y = 0; y < h - 1; y++) { let s = 0; for (let x = 0; x < w; x += 2) s += Math.abs(L(x, y + 1) - L(x, y)); rows[y] = s }
  let bestY = 0, scoreY = -1
  for (let p = 0; p < py; p++) { let s = 0; for (let y = p; y < h - 1; y += py) s += rows[y]!; if (s > scoreY) { scoreY = s; bestY = p } }
  const cols = new Float32Array(w)
  for (let y = bestY + 1; y < Math.min(h, bestY + py); y++) for (let x = 0; x < w - 1; x++) cols[x] = cols[x]! + Math.abs(L(x + 1, y) - L(x, y))
  let bestX = 0, scoreX = -1
  for (let p = 0; p < pxp; p++) { let s = 0; for (let x = p; x < w - 1; x += pxp) s += cols[x]!; if (s > scoreX) { scoreX = s; bestX = p } }
  /* The joint sits between pixel p and p+1. Down: sampleLaid counts v up from the face's bottom. */
  const u0 = ((bestX + 1) / w) * tile.widthMm
  const topV = (1 - (bestY + 1) / h) * tile.heightMm
  return { u0, v0: topV - unitH }
}

export async function laidSwatch(tile: LaidTile, px = 1536): Promise<Buffer> {
  const patch = Math.max(2400, 2 * Math.max(tile.widthMm, tile.heightMm)) / 1000
  /* The model is shown this: the real joints at least 2.5 pixels wide, set apart from any lines printed inside the face (modelJoint). */
  const { grout, bold } = modelJoint(tile)
  const minJoint = bold ? 2.5 * (patch * 1000) / px : 0
  const out = Buffer.alloc(px * px * 3)
  const rgb = [0, 0, 0]
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < px; i++) {
      sampleLaid(tile, grout, ((i + 0.5) / px) * patch, (1 - (j + 0.5) / px) * patch, rgb, tile.face, minJoint)
      const o = (j * px + i) * 3
      out[o] = rgb[0]!; out[o + 1] = rgb[1]!; out[o + 2] = rgb[2]!
    }
  }
  return sharp(out, { raw: { width: px, height: px, channels: 3 } }).png().toBuffer()
}

/* ----------------------------------------------------------------- stage */

/*
  THE ROOM, at the size the brief gives (ai/roomSpec.ts) — 4.4 m wide, 5.2 m
  deep and 2.7 m high when it gives none.

  THE CAMERA IS THE CATALOGUE'S, AND IT NEVER CHANGES. Commercial tile
  visualisations (Orientbell, Kajaria, Somany room scenes) are all shot the
  same way, and this one is too:

    level        no pitch, no roll: every vertical edge in the room is
                 perfectly vertical. The old camera looked DOWN across the
                 room at a corner; verticals leaned, and the model "corrected"
                 the view differently every time — a different angle per
                 generation.
    one-point    looking straight down the room at the back wall, which faces
                 the camera square: its joints run dead level, the floor's
                 joints converge on one vanishing point, and the side walls
                 recede evenly. The geometry a model reproduces most faithfully.
    lens shift   the horizon raised to 42 % from the top (an architectural
                 shift lens, not a tilt), so the floor — usually the hero —
                 fills the lower half and the ceiling is a thin strip.
    eye 1.25 m   seated-to-standing eye height, slightly right of centre, 1.4 m
                 behind the front wall line with a 64° lens — the long view a camera on a
                 tripod in the doorway gets.

  Everything drawn from the room — the layout, the detail-lock layers, the
  compositing planes — reads this one camera, so they always agree.
*/
export interface StageRoom { widthM: number; depthM: number; heightM: number }
export const STAGE_ROOM: StageRoom = { widthM: 4.4, depthM: 5.2, heightM: 2.7 }
const HFOV = 64
/* Where the horizon sits, as a fraction of the frame from the top. */
const HORIZON = 0.42
/* The camera's place: slightly right of centre, eye height, 1.4 m behind the front wall line. */
const cameraIn = (room: StageRoom) => ({ cx: room.widthM * 0.08, cy: Math.min(1.25, room.heightM - 1.0), cz: -1.4 })

const PAINT: [number, number, number] = [234, 229, 220]
const CEILING: [number, number, number] = [246, 244, 240]
const BARE_FLOOR: [number, number, number] = [200, 196, 188]

export interface StageSurfaces {
  floor?: LaidTile
  /** The side walls. */
  walls?: LaidTile
  /** The back wall — the hero, when there is one. Falls back to `walls`. */
  feature?: LaidTile
  /*
    One side wall each, when the user gave them DIFFERENT tiles ("tile 3 on
    the left wall, tile 4 on the right"). Each falls back to `walls`.
  */
  left?: LaidTile
  right?: LaidTile
  /** The skirting ("base tile"): a band SKIRTING_M high at the foot of every wall, cut from this tile. */
  skirting?: LaidTile
  /** The walls inside the shower enclosure, drawn in the back-left corner (zonesFor). */
  shower?: LaidTile
  /** The splashback above a vanity / kitchen counter, drawn on the right wall (zonesFor). */
  splash?: LaidTile
  /** Set by the flat renderers from the room (zonesFor) — never by callers. */
  zones?: StageZone[]
}

/*
  TILE ZONES, DRAWN — the shower walls and the splashback (Nov 2026 bathroom:
  "n2 … for shower wall only", "s1 as countertop back splash"). Described only
  in words and left as bare paint in reference image 1, the model placed them
  itself, and both generations laid the splashback along the WHOLE right wall
  from the floor to the mirror. A zone the layout draws is a zone the model
  copies, as the skirting showed — so each is drawn where a showroom puts it:

    shower      the back-left corner, 1.2 m along the back wall × 0.9 m along
                the left wall (the common 1200 × 900 enclosure), tiled from the
                floor to 2.1 m — the usual full-height shower tiling.
    splashback  the right wall, a band from the counter top at 850 mm (the
                standard vanity / kitchen counter height) to 600 mm above it,
                as long as the counter (1.2–1.5 m), with plain wall below —
                AND THE COUNTER ITSELF, drawn as a plain wall-hung block under
                the band (VANITY_M). A band drawn alone (24 Nov 2026, live run)
                read as a picture on the wall: the model kept it, put its own
                vanity further forward and ran the splashback on to the front
                of the room to meet it. The counter stands as near the camera
                as it can with all of it in frame (inFrameFrom), where a
                catalogue shot puts it.

  The brief names the same numbers (zoneLayout), so the fixtures — tray, glass,
  counter, basin — are put where the tiles already are.
*/
export interface StageZone {
  tile: LaidTile
  /** The flat view's plane: 2 back · 3 left · 4 right wall. */
  plane: 2 | 3 | 4
  /** The zone in that plane's own hit coordinates (metres); tiles are laid from (u0, v0). */
  u0: number; u1: number; v0: number; v1: number
}
export const SHOWER_M = { along: 1.2, deep: 0.9, high: 2.1 }
export const COUNTER_TOP_M = 0.85
export const SPLASH_M = 0.6
/* The counter under a splashback: a wall-hung vanity, 450 mm deep, its cabinet from 400 mm up, a 40 mm top. */
export const VANITY_M = { deep: 0.45, underside: 0.4, slab: 0.04 }

/*
  The nearest distance from the front wall line at which a point on a side wall
  (x across, y up) is inside the layout's frame (1536 × 1024), so a fixture
  placed there is seen whole.
*/
function inFrameFrom(room: StageRoom, x: number, y: number, aspect = 1.5): number {
  const { cx, cy, cz } = cameraIn(room)
  const tx = Math.tan((HFOV * Math.PI) / 360), ty = tx / aspect
  const shift = (2 * HORIZON - 1) * ty
  const across = cz + Math.abs(x - cx) / tx
  const up = y < cy ? cz + (cy - y) / (ty - shift) : cz + (y - cy) / (ty + shift)
  return Math.max(across, up)
}

/* Where the zones sit in a room of this size — the numbers the brief states too. */
export function zoneLayout(room: StageRoom) {
  const along = Math.min(SHOWER_M.along, room.widthM * 0.45)
  const deep = Math.min(SHOWER_M.deep, room.depthM * 0.4)
  const high = Math.min(SHOWER_M.high, room.heightM - 0.15)
  const length = Math.max(0.6, Math.min(1.5, Math.max(1.2, room.depthM * 0.25), room.depthM - 0.6))
  const top = Math.min(COUNTER_TOP_M + SPLASH_M, room.heightM - 0.1)
  /* Its near end, from the front wall line: 0.9 m inside the frame (seen whole, along its length, not end-on), and never closer to the back corner than 0.3 m. */
  const near = Math.max(0, Math.min(room.depthM - length - 0.3, inFrameFrom(room, room.widthM / 2, VANITY_M.underside) + 0.9))
  const from = room.depthM - near - length
  return {
    shower: { along, deep, high },
    splash: { from, length, bottom: COUNTER_TOP_M, top },
    vanity: { near, length, deep: Math.min(VANITY_M.deep, room.widthM * 0.25), underside: VANITY_M.underside, top: COUNTER_TOP_M },
  }
}

/* A solid block in the room (metres: x across from the centre, y up, z from the front wall line). */
export interface StageBox { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }
/* The fixtures the layout draws: the counter under a splashback. */
export function fixturesFor(surfaces: StageSurfaces, room: StageRoom): StageBox[] {
  if (!surfaces.splash) return []
  const v = zoneLayout(room).vanity
  const halfW = room.widthM / 2
  return [{ x0: halfW - v.deep, x1: halfW, y0: v.underside, y1: v.top, z0: v.near, z1: v.near + v.length }]
}
const CABINET: [number, number, number] = [214, 209, 201]
const COUNTER: [number, number, number] = [112, 108, 102]

export function zonesFor(surfaces: StageSurfaces, room: StageRoom): StageZone[] {
  const z = zoneLayout(room)
  const out: StageZone[] = []
  if (surfaces.shower) {
    out.push({ tile: surfaces.shower, plane: 2, u0: 0, u1: z.shower.along, v0: 0, v1: z.shower.high })
    out.push({ tile: surfaces.shower, plane: 3, u0: 0, u1: z.shower.deep, v0: 0, v1: z.shower.high })
  }
  /* The right wall's u runs from the front of the room, so its back corner is at depthM. */
  if (surfaces.splash) out.push({ tile: surfaces.splash, plane: 4, u0: room.depthM - z.splash.from - z.splash.length, u1: room.depthM - z.splash.from, v0: z.splash.bottom, v1: z.splash.top })
  return out
}
const withZones = (surfaces: StageSurfaces, room: StageRoom): StageSurfaces =>
  surfaces.shower || surfaces.splash ? { ...surfaces, zones: zonesFor(surfaces, room) } : surfaces
const zoneAt = (surfaces: StageSurfaces, h: { plane: number; u: number; v: number }) =>
  surfaces.zones?.find((z) => z.plane === h.plane && h.u >= z.u0 && h.u < z.u1 && h.v >= z.v0 && h.v < z.v1)

/*
  THE SKIRTING — a customer's "base tile for the wall" (Nov 2026: chessboard
  marble asked as the wall's base tile was laid on the floor instead). A row
  of pieces cut from the tile, 100 mm (4 in) high, along the foot of every
  tiled or painted wall, its vertical joints every tile width so they line up
  with a floor of the same width, and a joint along its top edge. A baseboard
  is "typically under 0.2 metres (8'')" (Wikipedia, Baseboard); 100 mm is the
  showroom standard here.
*/
export const SKIRTING_M = 0.1
const onSkirting = (surfaces: StageSurfaces, h: { s: number; v: number }) => !!surfaces.skirting && (h.s === 2 || h.s === 3) && h.v < SKIRTING_M

/*
  ONE RAY'S ANSWER. Both projections — the flat photograph and the 360° —
  ask the same question of the same box, and everything drawn from the room
  (the layout the model is shown, and the real-texture layers the finished
  picture is checked against, ai/tileLock.ts) reads it from here, so they can
  never disagree about where a joint is.
*/
interface Hit {
  /** -1 nothing · 0 floor · 1 ceiling · 2 the feature wall (straight ahead) · 3 another wall · 4 a fixture (the counter under a splashback) */
  s: number
  /** Where on the surface, in metres from the corner its laying starts at. */
  u: number
  v: number
  /** Distance factor along the ray. */
  t: number
  /** Millimetres of surface one sample covers there, along its longer (grazing) side. */
  foot: number
  /** Cosine of the angle the ray meets the surface at: 1 straight on, near 0 grazing. */
  cos: number
  corner: number
  shade: number
  /** Which flat plane was hit: 0 floor · 1 ceiling · 2 back · 3 left · 4 right wall (flat view); -1 none. */
  plane: number
  /** Which side wall a wall hit is on: 1 left · 2 right · 0 neither. */
  side: number
}
const newHit = (): Hit => ({ s: -1, u: 0, v: 0, t: 0, foot: 0, cos: 1, corner: Infinity, shade: 1, plane: -1, side: 0 })
type Caster = (i: number, j: number, h: Hit) => void

/*
  WHERE THE BACK WALL SITS IN THE FRAME, in per cent — the numbers the brief
  gives the model to check its framing against. With a level camera square to
  the back wall it projects to an exact rectangle, so "keep the view" becomes
  "keep these four lines here", which a model can actually verify.
*/
export function stageFrame(room: StageRoom = STAGE_ROOM, aspect = 1.5): { left: number; right: number; top: number; bottom: number } {
  const halfW = room.widthM / 2
  const { cx, cy, cz } = cameraIn(room)
  const d = room.depthM - cz
  const tx = Math.tan((HFOV * Math.PI) / 360), ty = tx / aspect
  const shift = (2 * HORIZON - 1) * ty
  const across = (X: number) => Math.round(Math.min(100, Math.max(0, (((X - cx) / d / tx) + 1) * 50)))
  const down = (Y: number) => Math.round(Math.min(100, Math.max(0, (1 - ((Y - cy) / d - shift) / ty) * 50)))
  return { left: across(-halfW), right: across(halfW), top: down(room.heightM), bottom: down(0) }
}

/* The flat photograph's camera, over a W × H grid of samples — the room, and any fixtures standing in it. */
function flatCaster(room: StageRoom, W: number, H: number, boxes: StageBox[] = []): Caster {
  const halfW = room.widthM / 2, depth = room.depthM, RH = room.heightM
  const { cx, cy, cz } = cameraIn(room)
  /* Level and square to the back wall: forward +z, right +x, up +y. */
  const fx = 0, fy = 0, fz = 1
  const rx = 1, ry = 0, rz = 0
  const ux = 0, uy = 1, uz = 0
  const tx = Math.tan((HFOV * Math.PI) / 360)
  const ty = tx * (H / W)
  /* The shift lens: moves the frame down the image plane, never tilts it. */
  const shift = (2 * HORIZON - 1) * ty
  const pixel = (2 * tx) / W

  return (i, j, h) => {
    const sx = ((2 * (i + 0.5)) / W - 1) * tx
    const sy = (1 - (2 * (j + 0.5)) / H) * ty + shift
    const dx = fx + rx * sx + ux * sy
    const dy = fy + ry * sx + uy * sy
    const dz = fz + rz * sx + uz * sy

    /* The nearest of the five planes the ray meets inside the room. */
    let t = Infinity, hit = -1, tt: number
    if (dy < 0 && (tt = -cy / dy) < t) { t = tt; hit = 0 }               // floor
    if (dy > 0 && (tt = (RH - cy) / dy) < t) { t = tt; hit = 1 }         // ceiling
    if (dz > 0 && (tt = (depth - cz) / dz) < t) { t = tt; hit = 2 }      // back wall
    if (dx < 0 && (tt = (-halfW - cx) / dx) < t) { t = tt; hit = 3 }     // left wall
    if (dx > 0 && (tt = (halfW - cx) / dx) < t) { t = tt; hit = 4 }      // right wall
    const len = Math.hypot(dx, dy, dz)
    /* A fixture in front of the room's surfaces hides them (slab test: the last face entered is the one hit). */
    for (const b of boxes) {
      let tmin = -Infinity, tmax = Infinity, axis = -1, sgn = 0, ok = true
      const o = [cx, cy, cz], d = [dx, dy, dz], lo = [b.x0, b.y0, b.z0], hi = [b.x1, b.y1, b.z1]
      for (let a = 0; a < 3 && ok; a++) {
        if (Math.abs(d[a]!) < 1e-12) { if (o[a]! < lo[a]! || o[a]! > hi[a]!) ok = false; continue }
        let t1 = (lo[a]! - o[a]!) / d[a]!, t2 = (hi[a]! - o[a]!) / d[a]!, sg = -1
        if (t1 > t2) { const k = t1; t1 = t2; t2 = k; sg = 1 }
        if (t1 > tmin) { tmin = t1; axis = a; sgn = sg }
        tmax = Math.min(tmax, t2)
      }
      if (!ok || tmax < tmin || tmin <= 0 || tmin >= t) continue
      /* Light as the walls take it: the top brightest, the long front next, the end facing the camera darker. */
      h.s = 4; h.side = 0; h.plane = -1; h.t = tmin; h.u = 0; h.v = cy + dy * tmin; h.corner = Infinity
      h.shade = axis === 1 ? (sgn > 0 ? 1.0 : 0.55) : axis === 0 ? 0.9 : 0.78
      h.cos = Math.max(0.02, Math.abs(d[axis]!) / len)
      h.foot = (tmin * pixel * 1000) / h.cos
      return
    }
    const px = cx + dx * t, py = cy + dy * t, pz = cz + dz * t
    let n = 1
    h.t = t
    switch (hit) {
      case 0: // floor: laid from the back-left corner, tile width across the room
        h.s = 0; h.u = px + halfW; h.v = depth - pz; h.shade = 1.0; n = -dy
        h.corner = Math.min(px + halfW, halfW - px, depth - pz)
        break
      case 1:
        h.s = 1; h.u = px + halfW; h.v = depth - pz; h.shade = 0.94; n = dy
        h.corner = Math.min(px + halfW, halfW - px, depth - pz, RH - py + 10)
        break
      case 2: // back wall: courses from the floor up, from the left corner across
        h.s = 2; h.u = px + halfW; h.v = py; h.shade = 0.93; n = dz
        h.corner = Math.min(px + halfW, halfW - px, py, RH - py)
        break
      case 3: // left wall, laid from the back corner towards the camera
        h.s = 3; h.side = 1; h.u = depth - pz; h.v = py; h.shade = 0.84; n = -dx
        h.corner = Math.min(depth - pz, py, RH - py)
        break
      case 4:
        h.s = 3; h.side = 2; h.u = pz; h.v = py; h.shade = 0.97; n = dx
        h.corner = Math.min(depth - pz, py, RH - py)
        break
      default:
        h.s = -1; h.corner = Infinity; h.shade = 1
    }
    h.plane = hit
    h.cos = Math.max(0.02, n / len)
    h.foot = (t * pixel * 1000) / h.cos
  }
}

/* What a surface is laid with, if anything. */
const tileOn = (surfaces: StageSurfaces, s: number, side = 0): LaidTile | undefined =>
  s === 0 ? surfaces.floor : s === 2 ? surfaces.feature ?? surfaces.walls
    : s === 3 ? (side === 1 ? surfaces.left : side === 2 ? surfaces.right : undefined) ?? surfaces.walls : undefined

/* Tiles whose joints are drawn wide in the picture the model is shown (see colourAt). */
const BOLD = new WeakMap<LaidTile, boolean>()

function groutsOf(surfaces: StageSurfaces) {
  const grouts = new Map<LaidTile, [number, number, number]>()
  const all = [surfaces.floor, surfaces.walls, surfaces.feature, surfaces.left, surfaces.right, surfaces.skirting, surfaces.shower, surfaces.splash]
  /* Each tile of a mix keeps its own grout and joint weight. */
  for (const t of [...all, ...all.flatMap((x) => x?.mix ?? [])]) {
    if (t && !grouts.has(t)) { grouts.set(t, groutFor(t.face, t.printed)); BOLD.set(t, t.joints !== false && (t.printed === true || contrasty(t.face))) }
  }
  return grouts
}

/* The joints for a picture the MODEL is shown (see modelJoint): wider and set apart wherever a face has inner lines. */
const BOLD_MODEL = new WeakMap<LaidTile, boolean>()
function modelGroutsOf(surfaces: StageSurfaces) {
  const grouts = new Map<LaidTile, [number, number, number]>()
  const all = [surfaces.floor, surfaces.walls, surfaces.feature, surfaces.left, surfaces.right, surfaces.skirting, surfaces.shower, surfaces.splash]
  for (const t of [...all, ...all.flatMap((x) => x?.mix ?? [])]) {
    if (t && !grouts.has(t)) { const j = modelJoint(t); grouts.set(t, j.grout); BOLD_MODEL.set(t, j.bold) }
  }
  return grouts
}

/* The colour of one hit, before light: the laid tile, or plain paint. */
function colourAt(surfaces: StageSurfaces, grouts: Map<LaidTile, [number, number, number]>, h: Hit, rgb: number[], bold: WeakMap<LaidTile, boolean> = BOLD) {
  /* A fixture is drawn plain — its top darker, as a counter — for the model to build in its own style. */
  if (h.s === 4) { const c = h.v >= COUNTER_TOP_M - VANITY_M.slab - 1e-6 ? COUNTER : CABINET; rgb[0] = c[0]; rgb[1] = c[1]; rgb[2] = c[2]; return }
  const zone = zoneAt(surfaces, h)
  if (zone) {
    /* The zone's tile laid from its own corner, and a joint along its edges — a clean, finished border. */
    const t = cellTile(zone.tile, h.u - zone.u0, h.v - zone.v0)
    const minJ = bold.get(zone.tile) ? JOINT_SAMPLES * h.foot * Math.sqrt(h.cos) : 0
    sampleLaid(t, grouts.get(t) ?? grouts.get(zone.tile)!, h.u - zone.u0, h.v - zone.v0, rgb, t.face, minJ)
    const edge = Math.min(h.u - zone.u0, zone.u1 - h.u, h.v - zone.v0, zone.v1 - h.v) * 1000
    if (edge < Math.max(JOINT_MM, minJ) / 2 + 1) { const g = grouts.get(zone.tile)!; rgb[0] = g[0]; rgb[1] = g[1]; rgb[2] = g[2] }
    return
  }
  if (onSkirting(surfaces, h)) {
    /* The tile's own bottom band, at true scale; its top edge a joint. */
    const t = surfaces.skirting!
    const minJ = bold.get(t) ? JOINT_SAMPLES * h.foot * Math.sqrt(h.cos) : 0
    sampleLaid(t, grouts.get(t)!, h.u, h.v, rgb, t.face, minJ)
    if ((SKIRTING_M - h.v) * 1000 < Math.max(JOINT_MM, minJ) / 2 + 1) { const g = grouts.get(t)!; rgb[0] = g[0]; rgb[1] = g[1]; rgb[2] = g[2] }
    return
  }
  const tile = tileOn(surfaces, h.s, h.side)
  /*
    In the picture the model is shown, a joint is never thinner than about one
    pixel: 2 mm across a room is a fraction of one, and averaged away it left
    the model a floor with no joints to copy. The tile is still drawn at its
    true size; only the line between tiles is held at a width that can be seen.
  */
  if (tile) { const t = cellTile(tile, h.u, h.v); sampleLaid(t, grouts.get(t) ?? grouts.get(tile)!, h.u, h.v, rgb, t.face, bold.get(tile) ? JOINT_SAMPLES * h.foot * Math.sqrt(h.cos) : 0); return }
  const c = h.s === 0 ? BARE_FLOOR : h.s === 1 ? CEILING : h.s < 0 ? null : PAINT
  if (c) { rgb[0] = c[0]; rgb[1] = c[1]; rgb[2] = c[2] } else { rgb[0] = rgb[1] = rgb[2] = 230 }
}

export async function renderStage(given: StageSurfaces, width = 1536, height = 1024, room: StageRoom = STAGE_ROOM): Promise<Buffer> {
  const surfaces = withZones(given, room)
  const SS = 2
  const W = width * SS
  const H = height * SS
  const out = Buffer.alloc(W * H * 3)
  const grouts = modelGroutsOf(surfaces)
  const cast = flatCaster(room, W, H, fixturesFor(surfaces, room))
  const h = newHit()
  const rgb = [0, 0, 0]

  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      cast(i, j, h)
      colourAt(surfaces, grouts, h, rgb, BOLD_MODEL)
      /* Soft shadow into every corner, and a little falloff with distance —
         enough to read as a room, while leaving the tile colour honest. */
      const ao = 1 - 0.22 * Math.exp(-h.corner / 0.18)
      const fall = 1 - Math.min(0.12, h.t * 0.016)
      const k = h.shade * ao * fall
      const o = (j * W + i) * 3
      out[o] = Math.min(255, rgb[0]! * k)
      out[o + 1] = Math.min(255, rgb[1]! * k)
      out[o + 2] = Math.min(255, rgb[2]! * k)
    }
  }
  return sharp(out, { raw: { width: W, height: H, channels: 3 } })
    .resize(width, height, { kernel: 'lanczos3' }).png().toBuffer()
}

/* ------------------------------------------------------------- 360° stage */

/*
  THE SAME ROOM, ALL THE WAY ROUND — the tile layout for a 360° panorama.

  A model asked for an equirectangular room draws tiles at whatever size it
  likes, with joints that wander where they should follow the projection's
  curves (the owner's review: "the accuracy is not properly maintained"). So,
  as for a flat mockup, the layout is drawn first: the camera in the middle of
  the room at 1.5 m, every surface laid from the real tile at its exact size —
  rendered directly in the equirectangular projection, so each joint is
  already the right curve in the right place.

  Image centre is straight ahead, at the FEATURE wall (the hero, as in the
  approved photograph); the other three walls take the wall tile. The floor
  is laid from the SAME corner as the flat layout's — the feature wall's left
  — so a room made from a mockup holds the same tiles, cut at the same walls.
*/
/* 6.4 × 7.2 m: a room a person could stand in the middle of, with walls — and
   anything standing against them — a natural three metres and more away. */
export const PANO_ROOM = { halfW: 3.2, halfD: 3.6, height: 2.8, eye: 1.5 }
export type PanoRoom = typeof PANO_ROOM

/*
  The room's shape can come from the analysis of the approved picture (see
  ai/roomAnalysis.ts) — a bathroom drawn in a 6.4 m box reads as a hall. It is
  clamped to rooms a camera can stand in the middle of: an estimate from one
  picture is a guide, not a survey.
*/
export function panoRoomFrom(est?: { widthM?: number; depthM?: number; heightM?: number; cameraHeightM?: number }): PanoRoom {
  const c = (v: number | undefined, lo: number, hi: number, d: number) => (v && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d)
  const height = c(est?.heightM, 2.4, 4.5, PANO_ROOM.height)
  return {
    halfW: c(est?.widthM, 2.4, 9, PANO_ROOM.halfW * 2) / 2,
    halfD: c(est?.depthM, 2.4, 10, PANO_ROOM.halfD * 2) / 2,
    height,
    eye: Math.min(height - 0.6, c(est?.cameraHeightM, 1.2, 1.7, PANO_ROOM.eye)),
  }
}

/*
  The room a mockup's tile layout was drawn in, as the 360° box — EXACTLY, not
  clamped to a guess's limits: it is the room, so the panorama must hold the
  same number of tiles the flat picture does.
*/
export function panoRoomOf(room: StageRoom): PanoRoom {
  return { halfW: room.widthM / 2, halfD: room.depthM / 2, height: room.heightM, eye: Math.min(1.5, room.heightM - 0.9) }
}

/* The 360° camera, over a W × W/2 grid of samples. */
function panoCaster(room: PanoRoom, W: number, H: number): Caster {
  const { halfW, halfD, height: RH, eye } = room
  const sinLon = new Float64Array(W), cosLon = new Float64Array(W)
  for (let i = 0; i < W; i++) {
    const lon = ((i + 0.5) / W - 0.5) * 2 * Math.PI
    sinLon[i] = Math.sin(lon); cosLon[i] = Math.cos(lon)
  }
  const sinLat = new Float64Array(H), cosLat = new Float64Array(H)
  for (let j = 0; j < H; j++) {
    const lat = (0.5 - (j + 0.5) / H) * Math.PI
    sinLat[j] = Math.sin(lat); cosLat[j] = Math.cos(lat)
  }
  const pixel = (2 * Math.PI) / W

  return (i, j, h) => {
    const cl = cosLat[j]!
    const dx = cl * sinLon[i]!, dy = sinLat[j]!, dz = cl * cosLon[i]!
    let t = Infinity, hit = -1, tt: number
    if (dy < 0 && (tt = -eye / dy) < t) { t = tt; hit = 0 }                 // floor
    if (dy > 0 && (tt = (RH - eye) / dy) < t) { t = tt; hit = 1 }           // ceiling
    if (dz > 0 && (tt = halfD / dz) < t) { t = tt; hit = 2 }                // ahead: feature wall
    if (dz < 0 && (tt = -halfD / dz) < t) { t = tt; hit = 3 }               // behind
    if (dx < 0 && (tt = -halfW / dx) < t) { t = tt; hit = 4 }               // left
    if (dx > 0 && (tt = halfW / dx) < t) { t = tt; hit = 5 }                // right
    const px = dx * t, py = eye + dy * t, pz = dz * t
    let n = 1
    h.t = t
    switch (hit) {
      case 0: // floor: from the feature wall's left corner, as in the flat layout
        h.s = 0; h.u = px + halfW; h.v = halfD - pz; h.shade = 1; n = -dy
        h.corner = Math.min(px + halfW, halfW - px, pz + halfD, halfD - pz)
        break
      case 1:
        h.s = 1; h.u = px + halfW; h.v = halfD - pz; h.shade = 0.95; n = dy
        h.corner = Math.min(px + halfW, halfW - px, pz + halfD, halfD - pz)
        break
      case 2:
        h.s = 2; h.u = px + halfW; h.v = py; h.shade = 0.93; n = dz
        h.corner = Math.min(px + halfW, halfW - px, py, RH - py)
        break
      case 3: case 4: case 5: {
        const along = hit === 3 ? halfW - px : hit === 4 ? halfD - pz : pz + halfD
        h.s = 3; h.side = hit === 4 ? 1 : hit === 5 ? 2 : 0; h.u = along; h.v = py
        h.shade = hit === 4 ? 0.86 : hit === 5 ? 0.96 : 0.9
        n = hit === 3 ? -dz : hit === 4 ? -dx : dx
        h.corner = Math.min(along, (hit === 3 ? 2 * halfW : 2 * halfD) - along, py, RH - py)
        break
      }
      default:
        h.s = -1; h.corner = Infinity; h.shade = 1
    }
    h.cos = Math.max(0.02, n)
    h.foot = (t * pixel * 1000) / h.cos
  }
}

export async function renderPanoStage(surfaces: StageSurfaces, width = 2048, room: PanoRoom = PANO_ROOM): Promise<Buffer> {
  const SS = 2
  const W = width * SS
  const H = W / 2
  const out = Buffer.alloc(W * H * 3)
  const grouts = modelGroutsOf(surfaces)
  const cast = panoCaster(room, W, H)
  const h = newHit()
  const rgb = [0, 0, 0]

  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      cast(i, j, h)
      colourAt(surfaces, grouts, h, rgb, BOLD_MODEL)
      const ao = 1 - 0.22 * Math.exp(-h.corner / 0.18)
      const k = h.shade * ao
      const o = (j * W + i) * 3
      out[o] = Math.min(255, rgb[0]! * k)
      out[o + 1] = Math.min(255, rgb[1]! * k)
      out[o + 2] = Math.min(255, rgb[2]! * k)
    }
  }
  return sharp(out, { raw: { width: W, height: H, channels: 3 } })
    .resize(width, width / 2, { kernel: 'lanczos3' }).png().toBuffer()
}

/* ---------------------------------------------------------------- layers */

/*
  THE REAL TILES, AT THE FINISHED PICTURE'S SIZE — what ai/tileLock.ts puts
  back into a generated picture.

  The layout above is what the model is SHOWN, at the size it is sent. These
  are the same room through the same camera at the size the picture is KEPT:
  every tiled pixel carrying the tile's own photograph, unlit, with which
  surface it belongs to and how many millimetres of tile it covers. Nothing
  here is generated: it is the catalogue's picture of the tile, projected.
*/
export type StageView = { kind: 'flat'; room: StageRoom } | { kind: 'pano'; room: PanoRoom }

export interface StageLayers {
  width: number
  height: number
  /** RGB, the tiles' own colour with no light on them. */
  albedo: Buffer
  /** 0 not tiled (or a corner between surfaces) · 1 floor · 2 walls · 3 feature wall. */
  surface: Uint8Array
  /** Millimetres of surface under each pixel. */
  foot: Float32Array
  /** The flat plane under each pixel, plus one (0 none): 1 floor · 2 ceiling · 3 back · 4 left · 5 right wall. */
  plane: Uint8Array
}

/*
  The face at half size, and half again: far from the camera one pixel covers
  many of the photograph's, and reading single ones would sparkle and moiré.
*/
const MIPS = new WeakMap<Face, Face[]>()
function mipsOf(face: Face): Face[] {
  const have = MIPS.get(face)
  if (have) return have
  const levels = [face]
  let cur = face
  while (cur.width >= 16 && cur.height >= 16) {
    const w = cur.width >> 1, h = cur.height >> 1
    const data = Buffer.alloc(w * h * 3)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const a = ((y * 2) * cur.width + x * 2) * 3, b = a + 3, c = a + cur.width * 3, d = c + 3
        const o = (y * w + x) * 3
        for (let k = 0; k < 3; k++) data[o + k] = (cur.data[a + k]! + cur.data[b + k]! + cur.data[c + k]! + cur.data[d + k]! + 2) >> 2
      }
    }
    cur = { data, width: w, height: h }
    levels.push(cur)
  }
  MIPS.set(face, levels)
  return levels
}

export function renderLayers(given: StageSurfaces, view: StageView, width: number, height: number, opts: { visibleJoints?: boolean; /** Samples per pixel along each axis (default 2). 1 for a 4K layer, whose faces already carry the detail. */ ss?: number } = {}): StageLayers {
  /* Zones are flat-view geometry (the 360° walls are numbered differently). */
  const surfaces = view.kind === 'flat' ? withZones(given, view.room) : { ...given, zones: undefined }
  const SS = opts.ss ?? 2
  const W = width * SS
  const H = height * SS
  const cast = view.kind === 'flat' ? flatCaster(view.room, W, H, fixturesFor(surfaces, view.room)) : panoCaster(view.room, W, H)
  const grouts = groutsOf(surfaces)
  const albedo = Buffer.alloc(width * height * 3)
  const surface = new Uint8Array(width * height)
  const foot = new Float32Array(width * height)
  const plane = new Uint8Array(width * height)
  const h = newHit()
  const rgb = [0, 0, 0]
  const idOf = (s: number, side: number) => {
    const tile = tileOn(surfaces, s, side)
    if (!tile) return 0
    return s === 0 ? 1 : tile === surfaces.feature && s === 2 ? 3 : 2
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, f = 0
      let id = -1
      for (let k = 0; k < 4; k++) {
        cast(x * SS + (k & 1), y * SS + (k >> 1), h)
        /* The skirting and the zones are left to the AI's own drawing of them: no wall tile is painted over them. */
        const here = onSkirting(surfaces, h) || zoneAt(surfaces, h) ? 0 : idOf(h.s, h.side)
        id = id === -1 || id === here ? here : 0
        if (here) {
          const laid = tileOn(surfaces, h.s, h.side)!
          const tile = cellTile(laid, h.u, h.v)
          /* The face at the detail this sample can hold — between the fine and the grazing side. */
          const levels = mipsOf(tile.face)
          const texel = tile.widthMm / tile.face.width
          const level = Math.min(levels.length - 1, Math.max(0, Math.round(Math.log2(Math.max(1, (h.foot * Math.sqrt(h.cos)) / texel)))))
          /* For compositing, joints as visible as in the picture the model was shown (see colourAt); the detail lock keeps the true 2 mm. */
          sampleLaid(tile, grouts.get(tile) ?? grouts.get(laid)!, h.u, h.v, rgb, levels[level], opts.visibleJoints && BOLD.get(laid) ? JOINT_SAMPLES * h.foot * Math.sqrt(h.cos) : 0)
          r += rgb[0]!; g += rgb[1]!; b += rgb[2]!
        }
        f += h.foot
      }
      const o = y * width + x
      surface[o] = id > 0 ? id : 0
      /* One output pixel is two samples across. */
      foot[o] = (f / 4) * SS
      /* The plane under the pixel centre (the last of its four samples sits nearest it). */
      plane[o] = h.plane + 1
      if (id > 0) { albedo[o * 3] = r / 4; albedo[o * 3 + 1] = g / 4; albedo[o * 3 + 2] = b / 4 }
    }
  }
  return { width, height, albedo, surface, foot, plane }
}
