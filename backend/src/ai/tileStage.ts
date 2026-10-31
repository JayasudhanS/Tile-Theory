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
export async function loadFace(image: Buffer, widthMm: number, heightMm: number): Promise<Face> {
  const long = 768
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

/* The joint colour: a shade darker than the tile, or lighter on a dark tile. */
function groutFor(face: Face): [number, number, number] {
  let r = 0, g = 0, b = 0
  const n = face.width * face.height
  for (let i = 0; i < n; i++) {
    r += face.data[i * 3]!; g += face.data[i * 3 + 1]!; b += face.data[i * 3 + 2]!
  }
  r /= n; g /= n; b /= n
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  const k = lum < 0.35 ? 1.35 : 0.8
  return [Math.min(255, r * k), Math.min(255, g * k), Math.min(255, b * k)]
}

const JOINT_MM = 2

/* One point of a laid surface: (u, v) in metres from the corner the laying starts at. */
function sampleLaid(tile: LaidTile, grout: [number, number, number], u: number, v: number, out: number[]) {
  const um = u * 1000
  const vm = v * 1000
  const fu = ((um % tile.widthMm) + tile.widthMm) % tile.widthMm
  const fv = ((vm % tile.heightMm) + tile.heightMm) % tile.heightMm
  const half = JOINT_MM / 2
  if (tile.joints !== false && (fu < half || fu > tile.widthMm - half || fv < half || fv > tile.heightMm - half)) {
    out[0] = grout[0]; out[1] = grout[1]; out[2] = grout[2]
    return
  }
  /* Bilinear, face top at the tile's top. Written out flat: this runs six
     million times a picture. */
  const { face } = tile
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
export async function laidSwatch(tile: LaidTile, px = 1536): Promise<Buffer> {
  const patch = Math.max(2400, 2 * Math.max(tile.widthMm, tile.heightMm)) / 1000
  const grout = groutFor(tile.face)
  const out = Buffer.alloc(px * px * 3)
  const rgb = [0, 0, 0]
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < px; i++) {
      sampleLaid(tile, grout, ((i + 0.5) / px) * patch, (1 - (j + 0.5) / px) * patch, rgb)
      const o = (j * px + i) * 3
      out[o] = rgb[0]!; out[o + 1] = rgb[1]!; out[o + 2] = rgb[2]!
    }
  }
  return sharp(out, { raw: { width: px, height: px, channels: 3 } }).png().toBuffer()
}

/* ----------------------------------------------------------------- stage */

/*
  THE ROOM: 4.4 m wide, 5.2 m deep, 2.7 m high. The camera stands near the
  front right at eye height, looking across to the back-left corner, so the
  floor, the back wall (the feature wall) and the long left wall are all in
  one wide, natural view — the composition a tile catalogue shoots.
*/
const ROOM = { halfW: 2.2, depth: 5.2, height: 2.7 }
const CAMERA = { x: 0.95, y: 1.5, z: 0.35 }
/* Aimed low enough that the floor — usually the hero — fills the lower half. */
const LOOK = { x: -0.8, y: 0.55, z: ROOM.depth }
const HFOV = 76

const PAINT: [number, number, number] = [234, 229, 220]
const CEILING: [number, number, number] = [246, 244, 240]

export interface StageSurfaces {
  floor?: LaidTile
  /** The side walls. */
  walls?: LaidTile
  /** The back wall — the hero, when there is one. Falls back to `walls`. */
  feature?: LaidTile
}

export async function renderStage(surfaces: StageSurfaces, width = 1536, height = 1024): Promise<Buffer> {
  const SS = 2
  const W = width * SS
  const H = height * SS
  const out = Buffer.alloc(W * H * 3)

  const grouts = new Map<LaidTile, [number, number, number]>()
  for (const t of [surfaces.floor, surfaces.walls, surfaces.feature]) if (t && !grouts.has(t)) grouts.set(t, groutFor(t.face))
  const back = surfaces.feature ?? surfaces.walls

  /* Camera basis. */
  let fx = LOOK.x - CAMERA.x, fy = LOOK.y - CAMERA.y, fz = LOOK.z - CAMERA.z
  const fl = Math.hypot(fx, fy, fz); fx /= fl; fy /= fl; fz /= fl
  /* right = forward × up(0,1,0); up = right × forward */
  let rx = fz, ry = 0, rz = -fx
  const rl = Math.hypot(rx, rz); rx /= rl; rz /= rl
  rx = -rx; rz = -rz
  const ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx
  const tx = Math.tan((HFOV * Math.PI) / 360)
  const ty = tx * (H / W)

  const rgb = [0, 0, 0]
  const { halfW, depth, height: RH } = ROOM

  for (let j = 0; j < H; j++) {
    const sy = (1 - (2 * (j + 0.5)) / H) * ty
    for (let i = 0; i < W; i++) {
      const sx = ((2 * (i + 0.5)) / W - 1) * tx
      const dx = fx + rx * sx + ux * sy
      const dy = fy + ry * sx + uy * sy
      const dz = fz + rz * sx + uz * sy

      /* The nearest of the five planes the ray meets inside the room. */
      let t = Infinity
      let hit = -1
      let tt: number
      if (dy < 0 && (tt = -CAMERA.y / dy) < t) { t = tt; hit = 0 }               // floor
      if (dy > 0 && (tt = (RH - CAMERA.y) / dy) < t) { t = tt; hit = 1 }         // ceiling
      if (dz > 0 && (tt = (depth - CAMERA.z) / dz) < t) { t = tt; hit = 2 }      // back wall
      if (dx < 0 && (tt = (-halfW - CAMERA.x) / dx) < t) { t = tt; hit = 3 }     // left wall
      if (dx > 0 && (tt = (halfW - CAMERA.x) / dx) < t) { t = tt; hit = 4 }      // right wall
      const px = CAMERA.x + dx * t, py = CAMERA.y + dy * t, pz = CAMERA.z + dz * t

      let shade = 1
      let corner = Infinity
      switch (hit) {
        case 0: // floor: laid from the back-left corner, tile width across the room
          if (surfaces.floor) sampleLaid(surfaces.floor, grouts.get(surfaces.floor)!, px + halfW, depth - pz, rgb)
          else { rgb[0] = 200; rgb[1] = 196; rgb[2] = 188 }
          shade = 1.0
          corner = Math.min(px + halfW, halfW - px, depth - pz)
          break
        case 1:
          rgb[0] = CEILING[0]; rgb[1] = CEILING[1]; rgb[2] = CEILING[2]
          shade = 0.94
          corner = Math.min(px + halfW, halfW - px, depth - pz, RH - py + 10)
          break
        case 2: // back wall: courses from the floor up, from the left corner across
          if (back) sampleLaid(back, grouts.get(back)!, px + halfW, py, rgb)
          else { rgb[0] = PAINT[0]; rgb[1] = PAINT[1]; rgb[2] = PAINT[2] }
          shade = 0.93
          corner = Math.min(px + halfW, halfW - px, py, RH - py)
          break
        case 3: // left wall, laid from the back corner towards the camera
          if (surfaces.walls) sampleLaid(surfaces.walls, grouts.get(surfaces.walls)!, depth - pz, py, rgb)
          else { rgb[0] = PAINT[0]; rgb[1] = PAINT[1]; rgb[2] = PAINT[2] }
          shade = 0.84
          corner = Math.min(depth - pz, py, RH - py)
          break
        case 4:
          if (surfaces.walls) sampleLaid(surfaces.walls, grouts.get(surfaces.walls)!, pz, py, rgb)
          else { rgb[0] = PAINT[0]; rgb[1] = PAINT[1]; rgb[2] = PAINT[2] }
          shade = 0.97
          corner = Math.min(depth - pz, py, RH - py)
          break
        default:
          rgb[0] = rgb[1] = rgb[2] = 230
      }
      /* Soft shadow into every corner, and a little falloff with distance —
         enough to read as a room, while leaving the tile colour honest. */
      const ao = 1 - 0.22 * Math.exp(-corner / 0.18)
      const fall = 1 - Math.min(0.12, t * 0.016)
      const k = shade * ao * fall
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
  as for a flat mockup, the layout is drawn first: a 5.2 × 5.6 m room, 2.7 m
  high, the camera in the middle at 1.5 m, every surface laid from the real
  tile at its exact size — rendered directly in the equirectangular
  projection, so each joint is already the right curve in the right place.

  Image centre is straight ahead, at the FEATURE wall (the hero, as in the
  approved photograph); the other three walls take the wall tile; the floor
  is laid in square courses from the room's centre line.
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

export async function renderPanoStage(surfaces: StageSurfaces, width = 2048, room: PanoRoom = PANO_ROOM): Promise<Buffer> {
  const SS = 2
  const W = width * SS
  const H = W / 2
  const out = Buffer.alloc(W * H * 3)
  const grouts = new Map<LaidTile, [number, number, number]>()
  for (const t of [surfaces.floor, surfaces.walls, surfaces.feature]) if (t && !grouts.has(t)) grouts.set(t, groutFor(t.face))
  const front = surfaces.feature ?? surfaces.walls
  const { halfW, halfD, height: RH, eye } = room
  const rgb = [0, 0, 0]

  for (let j = 0; j < H; j++) {
    const lat = (0.5 - (j + 0.5) / H) * Math.PI
    const cl = Math.cos(lat), sl = Math.sin(lat)
    for (let i = 0; i < W; i++) {
      const lon = ((i + 0.5) / W - 0.5) * 2 * Math.PI
      const dx = cl * Math.sin(lon), dy = sl, dz = cl * Math.cos(lon)

      let t = Infinity, hit = -1, tt: number
      if (dy < 0 && (tt = -eye / dy) < t) { t = tt; hit = 0 }                 // floor
      if (dy > 0 && (tt = (RH - eye) / dy) < t) { t = tt; hit = 1 }           // ceiling
      if (dz > 0 && (tt = halfD / dz) < t) { t = tt; hit = 2 }                // ahead: feature wall
      if (dz < 0 && (tt = -halfD / dz) < t) { t = tt; hit = 3 }               // behind
      if (dx < 0 && (tt = -halfW / dx) < t) { t = tt; hit = 4 }               // left
      if (dx > 0 && (tt = halfW / dx) < t) { t = tt; hit = 5 }                // right
      const px = dx * t, py = eye + dy * t, pz = dz * t

      let shade = 1, corner = Infinity
      switch (hit) {
        case 0:
          if (surfaces.floor) sampleLaid(surfaces.floor, grouts.get(surfaces.floor)!, px + halfW, pz + halfD, rgb)
          else { rgb[0] = 200; rgb[1] = 196; rgb[2] = 188 }
          corner = Math.min(px + halfW, halfW - px, pz + halfD, halfD - pz)
          break
        case 1:
          rgb[0] = CEILING[0]; rgb[1] = CEILING[1]; rgb[2] = CEILING[2]
          shade = 0.95
          corner = Math.min(px + halfW, halfW - px, pz + halfD, halfD - pz)
          break
        case 2:
          if (front) sampleLaid(front, grouts.get(front)!, px + halfW, py, rgb)
          else { rgb[0] = PAINT[0]; rgb[1] = PAINT[1]; rgb[2] = PAINT[2] }
          shade = 0.93
          corner = Math.min(px + halfW, halfW - px, py, RH - py)
          break
        case 3: case 4: case 5: {
          const along = hit === 3 ? halfW - px : hit === 4 ? halfD - pz : pz + halfD
          if (surfaces.walls) sampleLaid(surfaces.walls, grouts.get(surfaces.walls)!, along, py, rgb)
          else { rgb[0] = PAINT[0]; rgb[1] = PAINT[1]; rgb[2] = PAINT[2] }
          shade = hit === 4 ? 0.86 : hit === 5 ? 0.96 : 0.9
          corner = Math.min(along, (hit === 3 ? 2 * halfW : 2 * halfD) - along, py, RH - py)
          break
        }
        default:
          rgb[0] = rgb[1] = rgb[2] = 230
      }
      const ao = 1 - 0.22 * Math.exp(-corner / 0.18)
      const k = shade * ao
      const o = (j * W + i) * 3
      out[o] = Math.min(255, rgb[0]! * k)
      out[o + 1] = Math.min(255, rgb[1]! * k)
      out[o + 2] = Math.min(255, rgb[2]! * k)
    }
  }
  return sharp(out, { raw: { width: W, height: H, channels: 3 } })
    .resize(width, width / 2, { kernel: 'lanczos3' }).png().toBuffer()
}
