import type { StageLayers } from './tileStage.js'

/*
  TILE COMPOSITING — the exact tiles painted into the AI's picture.

  An image model makes a convincing room, but not a dependable tile: across
  runs of the same request it drew a printed checker four, five or six
  squares to a tile, dropped joints, or ran joints diagonally along a printed
  lattice. The layout the app renders (ai/tileStage.ts) has none of those
  faults — every tile at its true size, its print, its joints — but it is
  not a room. So the model makes the room, and the tiles are put back:

    1. ALIGN    each tiled plane (floor, back, left, right wall) is flat, so
                the layout of that plane maps onto the picture through ONE
                homography: a plain shift found by search, then a small
                correction anchored to it, on brightness at a heavy blur.
    2. CHECK    against MASKS from a vision model (ai/surfaceMasks.ts): the
                layout's floor must land on the picture's floor, each layout
                wall on wall, and — the corner test — every wall the model
                outlined must lie inside ONE layout wall. A picture whose room
                is not the layout's room is left exactly as drawn.
    3. REPAINT  every pixel of a tiled plane takes the true tile, lit by the
                picture's own light per colour, at a scale coarser than any
                print — so warm lamps, daylight and shadows stay.
    4. KEEP     everything the masks call an object (bed, rug, plant, window,
                art…), with a small margin, is left exactly as drawn.

  Without masks the step does nothing: guessing objects from colour tiled
  over a beige bedsheet in practice (the older colour test below remains
  only for completeness and is not used by the app).
*/

export interface Raw3 { data: Buffer; width: number; height: number }

export interface Composited {
  data: Buffer
  /** Share of the tiled area that now shows the true tiles, 0–1. */
  coverage: number
  /** Share of each plane (as it lies in the picture) the vision model outlined as that surface or an object on it; under 0.6 the plane is left as drawn. */
  outlined?: Record<number, number>
  /** How well each plane lined up (normalised correlation, coarse level), by plane id. */
  fit: Record<number, number>
  /** True when anything was changed. */
  applied: boolean
  note?: string
  /** Of the layout's tiled pixels, the share left as drawn and why: an object, the wrong kind of surface or unlabelled, or a colour that is not the tile. */
  skipped?: { object: number; surface: number; colour: number }
  /** Milliseconds per step — match (perspective registration), classify (what is tile), light, paint, validate. Measured, for the history. */
  ms?: Record<string, number>
  /*
    CHECKED BEFORE THE PICTURE IS KEPT: how many tile pixels landed on a
    protected object (mirror, glass, fitting) or inside a solid one. Both are
    zero by construction — the counts are measured, not assumed, and a
    non-zero count is cleared and logged.
  */
  validation?: { protectedLeak: number; solidLeak: number; protectedPx: number; /** Open-wall pixels painted over the AI's glare (its colour was not the tile's). */ overruledPx?: number }
  /** When the model moved or stretched the frame and the back wall anchored the planes: by how much. */
  anchored?: { sx: number; sy: number } | null
  /** How each pixel was painted — kept so the tiles can be painted again at full size (repaintAt). */
  plan?: PaintPlan
}

/*
  THE PAINT PLAN — everything the composite decided, at the picture's size:
  which pixels show the true tile and how much (alpha), the light on them
  (shade per colour, reflection), and where each plane of the layout landed
  (homs: layout pixel → picture pixel). All of it is smooth or geometric, so
  it scales up exactly — which is what lets the tiles be painted a second
  time at 4K from the product photographs (repaintAt) instead of being
  enlarged by an upscaler that repaints their design.
*/
export interface PaintPlan {
  width: number
  height: number
  alpha: Float32Array
  covered: Uint8Array
  shade: [Float32Array, Float32Array, Float32Array]
  highlight: Float32Array
  homs: [number, Mat][]
}

/* Soft knee: everything above 222 is compressed toward ~252, never to 255, so pale-on-pale chips and veins stay apart. */
const knee = (v: number) => (v <= 222 ? v : 222 + 30 * (1 - Math.exp(-(v - 222) / 40)))

function sampleF(a: Float32Array, w: number, h: number, x: number, y: number): number {
  const fx = Math.min(w - 1, Math.max(0, x)), fy = Math.min(h - 1, Math.max(0, y))
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1)
  const ax = fx - x0, ay = fy - y0
  return a[y0 * w + x0]! * (1 - ax) * (1 - ay) + a[y0 * w + x1]! * ax * (1 - ay) + a[y1 * w + x0]! * (1 - ax) * ay + a[y1 * w + x1]! * ax * ay
}

/*
  THE TILES, PAINTED AGAIN AT FULL SIZE.

  `picture` is the finished, enlarged picture (Real-ESRGAN to 4K); `layers`
  is the room's layout rendered at THAT size from the product photographs;
  `plan` is what the composite decided at the model's size. Every pixel the
  plan painted is painted again here: the layout pixel it shows is found
  through the plane's own homography (scaled up), its true colour is read
  from the full-size layout, and the plan's light and reflection — smooth,
  so they scale — are put on it. The upscaler's version of the tile, with
  its brush-stroke speckles and softened prints, is replaced by the product.
  Furniture and everything else stays exactly as enhanced.
*/
export function repaintAt(picture: Raw3, layers: StageLayers, plan: PaintPlan): { data: Buffer; painted: number } {
  const W = picture.width, H = picture.height
  if (layers.width !== W || layers.height !== H) return { data: picture.data, painted: 0 }
  const sx = W / plan.width, sy = H / plan.height
  const inv = new Map(plan.homs.map(([k, m]) => [k, invert(m)] as const))
  const out = Buffer.from(picture.data)
  const pw = plan.width, ph = plan.height
  let painted = 0
  for (let y = 0; y < H; y++) {
    const ly = (y + 0.5) / sy - 0.5
    for (let x = 0; x < W; x++) {
      const lx = (x + 0.5) / sx - 0.5
      const a = sampleF(plan.alpha, pw, ph, lx, ly)
      if (a <= 0.01) continue
      const k = plan.covered[Math.min(ph - 1, Math.max(0, Math.round(ly))) * pw + Math.min(pw - 1, Math.max(0, Math.round(lx)))]!
      const m = inv.get(k)
      if (!m) continue
      /* Picture (small) → layout (small) through the plane's homography, then up to the full-size layout. */
      const [ux, uy] = apply(m, (x + 0.5) / sx, (y + 0.5) / sy)
      const fx = ux * sx - 0.5, fy = uy * sy - 0.5
      const x0 = Math.floor(fx), y0 = Math.floor(fy)
      if (x0 < 0 || y0 < 0 || x0 + 1 >= W || y0 + 1 >= H) continue
      const p00 = y0 * W + x0
      if (layers.plane[p00] !== k || !layers.surface[p00]) continue
      const ax = fx - x0, ay = fy - y0
      const b00 = (1 - ax) * (1 - ay), b01 = ax * (1 - ay), b10 = (1 - ax) * ay, b11 = ax * ay
      const h = sampleF(plan.highlight, pw, ph, lx, ly)
      const o = (y * W + x) * 3
      for (let c = 0; c < 3; c++) {
        const alb = layers.albedo[p00 * 3 + c]! * b00 + layers.albedo[(p00 + 1) * 3 + c]! * b01
          + layers.albedo[(p00 + W) * 3 + c]! * b10 + layers.albedo[(p00 + W + 1) * 3 + c]! * b11
        const lit = knee(alb * sampleF(plan.shade[c]!, pw, ph, lx, ly))
        const v = lit + h * (1 - lit / 255)
        out[o + c] = Math.max(0, Math.min(255, Math.round(v * a + picture.data[o + c]! * (1 - a))))
      }
      painted++
    }
  }
  return { data: out, painted }
}

/* ------------------------------------------------------------- utilities */

const lumOf = (d: Buffer | Float32Array, i: number) => 0.299 * d[i * 3]! + 0.587 * d[i * 3 + 1]! + 0.114 * d[i * 3 + 2]!

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r < 1) return src.slice()
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    let s = 0
    const row = y * w
    for (let x = -r; x <= r; x++) s += src[row + Math.min(w - 1, Math.max(0, x))]!
    for (let x = 0; x < w; x++) {
      tmp[row + x] = s / (2 * r + 1)
      s += src[row + Math.min(w - 1, x + r + 1)]! - src[row + Math.max(0, x - r)]!
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0
    for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]!
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / (2 * r + 1)
      s += tmp[Math.min(h - 1, y + r + 1) * w + x]! - tmp[Math.max(0, y - r) * w + x]!
    }
  }
  return out
}
/* Three box passes ≈ a Gaussian. */
export const blur = (src: Float32Array, w: number, h: number, sigma: number) => {
  const r = Math.max(0, Math.round(sigma * 0.95))
  return r < 1 ? src.slice() : boxBlur(boxBlur(boxBlur(src, w, h, r), w, h, r), w, h, r)
}

export function resizeLum(src: Float32Array, w: number, h: number, W: number, H: number): Float32Array {
  /* Area average for shrinking. */
  const out = new Float32Array(W * H)
  const sx = w / W, sy = h / H
  for (let y = 0; y < H; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy))
    for (let x = 0; x < W; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx))
      let s = 0, n = 0
      for (let yy = y0; yy < y1 && yy < h; yy++) for (let xx = x0; xx < x1 && xx < w; xx++) { s += src[yy * w + xx]!; n++ }
      out[y * W + x] = n ? s / n : 0
    }
  }
  return out
}

function bilinear(img: Float32Array, w: number, h: number, x: number, y: number): number {
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return NaN
  const x0 = x | 0, y0 = y | 0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1)
  const ax = x - x0, ay = y - y0
  return img[y0 * w + x0]! * (1 - ax) * (1 - ay) + img[y0 * w + x1]! * ax * (1 - ay) + img[y1 * w + x0]! * (1 - ax) * ay + img[y1 * w + x1]! * ax * ay
}

/* ------------------------------------------------------------ homography */

type Mat = number[] // 9, row major, m[8] = 1

/* The homography that sends the four `src` points to the four `dst` points. */
function fromCorners(src: [number, number][], dst: [number, number][]): Mat {
  const A: number[][] = [], b: number[] = []
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i]!, [u, v] = dst[i]!
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u)
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v)
  }
  /* Gaussian elimination with partial pivoting. */
  const n = 8
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r]![c]!) > Math.abs(A[p]![c]!)) p = r
    ;[A[c], A[p]] = [A[p]!, A[c]!]; [b[c], b[p]] = [b[p]!, b[c]!]
    const d = A[c]![c]! || 1e-12
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = A[r]![c]! / d
      if (!f) continue
      for (let k = c; k < n; k++) A[r]![k]! -= f * A[c]![k]!
      b[r]! -= f * b[c]!
    }
  }
  const h = b.map((v, i) => v / (A[i]![i]! || 1e-12))
  return [...h, 1]
}

const apply = (m: Mat, x: number, y: number): [number, number] => {
  const w = m[6]! * x + m[7]! * y + m[8]!
  return [(m[0]! * x + m[1]! * y + m[2]!) / w, (m[3]! * x + m[4]! * y + m[5]!) / w]
}

function invert(m: Mat): Mat {
  const [a, b, c, d, e, f, g, h, i] = m as [number, number, number, number, number, number, number, number, number]
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g
  const det = a * A + b * B + c * C || 1e-12
  const inv = [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det)
  return inv.map((v) => v / inv[8]!)
}

/* A homography as the eight offsets of the frame's corners: small, comparable numbers to search over. */
export function homOf(params: number[], W: number, H: number): Mat {
  const src: [number, number][] = [[0, 0], [W, 0], [W, H], [0, H]]
  const dst = src.map(([x, y], k) => [x + params[k * 2]!, y + params[k * 2 + 1]!] as [number, number])
  return fromCorners(src, dst)
}

/* Nelder–Mead, minimising f. */
function minimise(f: (p: number[]) => number, start: number[], step: number, iters: number): { p: number[]; v: number } {
  const n = start.length
  let simplex = [start.slice()]
  for (let i = 0; i < n; i++) { const p = start.slice(); p[i]! += step; simplex.push(p) }
  let vals = simplex.map(f)
  for (let it = 0; it < iters; it++) {
    const order = vals.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]).map(([, i]) => i)
    simplex = order.map((i) => simplex[i]!); vals = order.map((i) => vals[i]!)
    const centroid = new Array(n).fill(0)
    for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) centroid[k] += simplex[i]![k]! / n
    const worst = simplex[n]!
    const at = (t: number) => centroid.map((c, k) => c + t * (worst[k]! - c))
    const r = at(-1), fr = f(r)
    if (fr < vals[0]!) {
      const e = at(-2), fe = f(e)
      if (fe < fr) { simplex[n] = e; vals[n] = fe } else { simplex[n] = r; vals[n] = fr }
    } else if (fr < vals[n - 1]!) { simplex[n] = r; vals[n] = fr }
    else {
      const cpt = at(0.5), fc = f(cpt)
      if (fc < vals[n]!) { simplex[n] = cpt; vals[n] = fc }
      else {
        for (let i = 1; i <= n; i++) { simplex[i] = simplex[i]!.map((v, k) => simplex[0]![k]! + 0.5 * (v - simplex[0]![k]!)); vals[i] = f(simplex[i]!) }
      }
    }
    if (Math.abs(vals[n]! - vals[0]!) < 1e-6) break
  }
  const best = vals.indexOf(Math.min(...vals))
  return { p: simplex[best]!, v: vals[best]! }
}

/* Normalised correlation of the layout (at `pts`) against the picture at H·pts. */
export function ncc(lay: Float32Array, pic: Float32Array, w: number, h: number, pts: Int32Array, m: Mat): number {
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0
  for (let k = 0; k < pts.length; k += 2) {
    const x = pts[k]!, y = pts[k + 1]!
    const [u, v] = apply(m, x, y)
    const b = bilinear(pic, w, h, u, v)
    if (Number.isNaN(b)) continue
    const a = lay[y * w + x]!
    n++; sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b
  }
  if (n < 50) return -1
  const ca = saa - sa * sa / n, cb = sbb - sb * sb / n
  return (sab - sa * sb / n) / Math.sqrt(Math.max(1e-9, ca * cb))
}

/* ------------------------------------------------------------- the step */

const TILED_PLANES = [1, 3, 4, 5] // floor, back, left, right (plane ids +1)

export function compositeTiles(
  picture: Raw3,
  layers: StageLayers,
  /** The layout as the model was shown it (lit, with paint and ceiling), same size as the picture. */
  stage: Raw3,
  /* `classes`: per object pixel, 1 solid · 2 protected (mirror, glass, fittings) · 3 sparse (plants) — see ai/surfaceMasks.ts. */
  opts: { minFit?: number; maxDrift?: number; masks?: Uint8Array; classes?: Uint8Array } = {},
): Composited {
  const W = picture.width, H = picture.height, N = W * H
  const tStart = Date.now()
  const ms: Record<string, number> = {}
  const asIs = (note: string): Composited => ({ data: picture.data, coverage: 0, fit: {}, applied: false, note, ms: { ...ms, match: ms.match ?? Date.now() - tStart } })
  if (layers.width !== W || layers.height !== H || stage.width !== W || stage.height !== H) return asIs('sizes differ')

  /* ---- 1. align, at registration size */
  const R = 480 / W
  const rw = Math.round(W * R), rh = Math.round(H * R)
  const picL = new Float32Array(N), stgL = new Float32Array(N)
  for (let i = 0; i < N; i++) { picL[i] = lumOf(picture.data, i); stgL[i] = lumOf(stage.data, i) }
  /*
    Lined up on brightness at a heavy blur, where any tile pattern is an even
    tone and the room's big shapes remain. This only FINDS the frame; whether
    it is right is decided by the masks below, which brightness cannot fool.
  */
  const picR0 = resizeLum(picL, W, H, rw, rh), stgR0 = resizeLum(stgL, W, H, rw, rh)
  const picR = picR0, stgR = stgR0
  const shape = (img: Float32Array, sigma: number) => blur(img, rw, rh, sigma)
  /* Plane ids at registration size (nearest). */
  const planeR = new Uint8Array(rw * rh)
  const tiledR = new Uint8Array(rw * rh)
  for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
    const sx = Math.min(W - 1, Math.round((x + 0.5) / R)), sy = Math.min(H - 1, Math.round((y + 0.5) / R))
    planeR[y * rw + x] = layers.plane[sy * W + sx]!
    tiledR[y * rw + x] = layers.surface[sy * W + sx]! ? 1 : 0
  }
  const pointsWhere = (keep: (i: number) => boolean, stride: number) => {
    const out: number[] = []
    for (let y = 2; y < rh - 2; y += stride) for (let x = 2; x < rw - 2; x += stride) if (keep(y * rw + x)) out.push(x, y)
    return Int32Array.from(out)
  }
  const shapes = new Map<number, { a: Float32Array; b: Float32Array }>()
  const shapesAt = (sigma: number) => {
    let s = shapes.get(sigma)
    if (!s) { s = { a: shape(stgR, sigma), b: shape(picR, sigma) }; shapes.set(sigma, s) }
    return s
  }
  /*
    The correction is kept close to a plain shift: corners moving apart from
    one another (a tilt, a stretch) cost far more than moving together. A model
    that kept the camera moves a picture, it does not warp it.
  */
  const fitAt = (sigma: number, pts: Int32Array, start: number[], step: number, iters: number, anchor: number[]) => {
    const { a, b } = shapesAt(sigma)
    const cost = (p: number[]) => {
      let s = 0
      for (let i = 0; i < 8; i++) s += (p[i]! - anchor[i]!) ** 2
      return Math.sqrt(s / 8) / rw
    }
    const res = minimise((p) => -ncc(a, b, rw, rh, pts, homOf(p, rw, rh)) + 6 * cost(p), start, step, iters)
    return { p: res.p, score: ncc(a, b, rw, rh, pts, homOf(res.p, rw, rh)) }
  }
  /* The plain shift, by trying every one in a window: robust where a search can wander. */
  const shiftSearch = (sigma: number, pts: Int32Array, range: number) => {
    const { a, b } = shapesAt(sigma)
    let best = { dx: 0, dy: 0, s: -Infinity }
    for (let dy = -range; dy <= range; dy += 1) for (let dx = -range; dx <= range; dx += 1) {
      const p = [dx, dy, dx, dy, dx, dy, dx, dy]
      const s = ncc(a, b, rw, rh, pts, homOf(p, rw, rh)) - 0.002 * Math.hypot(dx, dy)
      if (s > best.s) best = { dx, dy, s }
    }
    return [best.dx, best.dy, best.dx, best.dy, best.dx, best.dy, best.dx, best.dy]
  }

  /* Whole room first: a plain shift, then a small correction anchored to it. */
  const all = pointsWhere(() => true, 2)
  const shift = shiftSearch(10, all, 14)
  const coarse = fitAt(10, all, shift, 1.5, 240, shift)
  /* Then to a pixel, at a light blur, kept near the coarse answer. */
  const global = fitAt(3, all, coarse.p, 0.4, 200, coarse.p)

  /* Then each tiled plane on its own, from there, with a margin so its edges count. */
  const near = (i: number, k: number, r: number) => {
    const x = i % rw, y = (i / rw) | 0
    for (let dy = -r; dy <= r; dy += 2) for (let dx = -r; dx <= r; dx += 2) {
      const xx = x + dx, yy = y + dy
      if (xx >= 0 && yy >= 0 && xx < rw && yy < rh && planeR[yy * rw + xx] === k) return true
    }
    return false
  }
  /*
    THE SAFETY TEST: DOES THE PICTURE SHOW THE RIGHT TILE IN THE RIGHT PLACE?

    Brightness cannot say: a bed, a rug or a window's light moves it whether
    the frame is right or not. What can: inside the area the layout lays the
    FLOOR tile, the picture should look like that tile — its hue and how busy
    it is — and inside the WALL tile's area, like the wall tile. Both are
    nearly blind to light. A frame that slipped puts wall where the layout has
    floor, and the agreement drops; furniture is neither tile and is ignored.
  */
  const feat = (rgb: [Float32Array, Float32Array, Float32Array], L: Float32Array) => {
    const s = 4
    const r = blur(rgb[0], rw, rh, s), g = blur(rgb[1], rw, rh, s), b = blur(rgb[2], rw, rh, s)
    const gm = new Float32Array(rw * rh)
    for (let y = 1; y < rh - 1; y++) for (let x = 1; x < rw - 1; x++) {
      const i = y * rw + x
      gm[i] = Math.hypot(L[i + 1]! - L[i - 1]!, L[i + rw]! - L[i - rw]!)
    }
    const gb = blur(gm, rw, rh, s), lb = blur(L, rw, rh, s)
    const out = { c1: new Float32Array(rw * rh), c2: new Float32Array(rw * rh), t: new Float32Array(rw * rh) }
    for (let i = 0; i < rw * rh; i++) {
      const l = (r[i]! + g[i]! + b[i]!) / 3 + 20
      out.c1[i] = (r[i]! - g[i]!) / l; out.c2[i] = (g[i]! - b[i]!) / l
      out.t[i] = gb[i]! / (lb[i]! + 10)
    }
    return out
  }
  const chanR = (src: Buffer, c: number) => resizeLum(Float32Array.from({ length: N }, (_, i) => src[i * 3 + c]!), W, H, rw, rh)
  const pf = feat([chanR(picture.data, 0), chanR(picture.data, 1), chanR(picture.data, 2)], picR0)
  const albL = resizeLum(Float32Array.from({ length: N }, (_, i) => lumOf(layers.albedo, i)), W, H, rw, rh)
  const af = feat([chanR(layers.albedo, 0), chanR(layers.albedo, 1), chanR(layers.albedo, 2)], albL)
  /* Each tile's look (by surface: floor, walls, feature wall), from the layout's own pixels. */
  const surfR = new Uint8Array(rw * rh)
  for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
    surfR[y * rw + x] = layers.surface[Math.min(H - 1, Math.round((y + 0.5) / R)) * W + Math.min(W - 1, Math.round((x + 0.5) / R))]!
  }
  const looks = new Map<number, { m: number[]; s: number[] }>()
  for (const id of [1, 2, 3]) {
    const acc = [[], [], []] as number[][]
    for (let i = 0; i < rw * rh; i += 3) if (surfR[i] === id) { acc[0]!.push(af.c1[i]!); acc[1]!.push(af.c2[i]!); acc[2]!.push(af.t[i]!) }
    if (acc[0]!.length < 50) continue
    const ms = acc.map((a) => { const m = a.reduce((p, q) => p + q, 0) / a.length; return [m, Math.sqrt(a.reduce((p, q) => p + (q - m) ** 2, 0) / a.length)] as const })
    looks.set(id, { m: ms.map((v) => v[0]), s: ms.map((v, j) => Math.max(v[1], j === 2 ? 0.02 : 0.015)) })
  }
  const classify = (i: number): number => {
    let best = 0, bd = 3
    for (const [id, lk] of looks) {
      const d = Math.hypot((pf.c1[i]! - lk.m[0]!) / lk.s[0]!, (pf.c2[i]! - lk.m[1]!) / lk.s[1]!, (pf.t[i]! - lk.m[2]!) / lk.s[2]!) / Math.sqrt(3)
      if (d < bd) { bd = d; best = id }
    }
    return best
  }
  /* Of the plane's points that look like SOME tile, the share that look like ITS tile. */
  /* With masks from a vision model: the plane's points must land on that KIND of surface (floor or wall). */
  const maskR = opts.masks ? new Uint8Array(rw * rh) : null
  if (maskR && opts.masks) {
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      maskR[y * rw + x] = opts.masks[Math.min(H - 1, Math.round((y + 0.5) / R)) * W + Math.min(W - 1, Math.round((x + 0.5) / R))]!
    }
  }
  const surfaceKind = (plane: number) => (plane === 1 ? 1 : 2)
  /* Floor is 1; each wall in the masks has its own number from 10. */
  const kindOf = (label: number) => (label === 1 ? 1 : label >= 10 ? 2 : 0)
  /* For each wall plane, the picture wall it landed on (most of it); checked for clashes after. */
  const wallHits = new Map<string, number>()
  const agreement = (k: number, m: Mat): number => {
    if (maskR) {
      let mine = 0, any = 0
      const walls = new Map<number, number>()
      for (let y = 3; y < rh - 3; y += 2) for (let x = 3; x < rw - 3; x += 2) {
        const i = y * rw + x
        if (planeR[i] !== k || !surfR[i]) continue
        const [u, v] = apply(m, x, y)
        const ui = Math.round(u), vi = Math.round(v)
        if (ui < 0 || vi < 0 || ui >= rw || vi >= rh) continue
        const c = maskR[vi * rw + ui]!
        if (!kindOf(c)) continue
        any++
        if (kindOf(c) !== surfaceKind(k)) continue
        if (c >= 10) walls.set(c, (walls.get(c) ?? 0) + 1)
        else mine++
      }
      if (any < 40) return 0
      if (surfaceKind(k) === 1) return mine / any
      /* Which picture walls this layout wall landed on: checked across planes once all are fitted. */
      let onWall = 0
      for (const [id, n] of walls) { onWall += n; wallHits.set(`${id}:${k}`, n) }
      return onWall / any
    }
    if (looks.size < 2) return 1
    let mine = 0, any = 0
    for (let y = 3; y < rh - 3; y += 2) for (let x = 3; x < rw - 3; x += 2) {
      const i = y * rw + x
      if (planeR[i] !== k || !surfR[i]) continue
      const [u, v] = apply(m, x, y)
      const ui = Math.round(u), vi = Math.round(v)
      if (ui < 0 || vi < 0 || ui >= rw || vi >= rh) continue
      const c = classify(vi * rw + ui)
      if (!c) continue
      any++
      if (c === surfR[i]) mine++
    }
    return any < 40 ? 0 : mine / any
  }

  const homs = new Map<number, Mat>()
  const fit: Record<number, number> = {}
  const drifts: Record<number, [number, number]> = {}
  /* Set when the back-wall anchor (below) rescued a plane: the frame's stretch on each axis. */
  let anchoredOn: { sx: number; sy: number } | null = null
  const nearMiss = new Map<number, { p: number[]; score: number }>()
  let partialNote: string | undefined
  /* Masks are a direct test, so a stricter bar; the colour guess is looser. */
  const minFit = opts.minFit ?? (opts.masks ? 0.9 : 0.8)
  const maxDrift = opts.maxDrift ?? 0.05
  for (const k of TILED_PLANES) {
    let count = 0
    for (let i = 0; i < rw * rh; i++) if (planeR[i] === k && tiledR[i]) count++
    if (count < rw * rh * 0.02) continue
    /*
      Matched on the plane's EDGES, where it meets the other planes, not on its
      inside. The inside is the tile pattern, which the model may have drawn
      wrong (that is why it is repainted), and a wrong pattern must not steer
      the fit. The edges are where the room's shape is.
    */
    const pts = pointsWhere((i) => near(i, k, 10), 2)
    let r = fitAt(8, pts, global.p, 1, 200, global.p)
    r = fitAt(3, pts, r.p, 0.3, 160, global.p)
    /* Judged where even a large wrong pattern is only a tone: on the room's shape alone. */
    r = { p: r.p, score: agreement(k, homOf(r.p, rw, rh)) }
    fit[k] = Math.round(r.score * 1000) / 1000
    /*
      ONLY A SMALL, CONFIDENT CORRECTION IS TRUSTED. A model that kept the
      layout's camera needs its frame corners moved a few per cent at most; a
      bigger move means it drew a different room (another window wall, a wall
      out of view), and painting the layout's plane into it smears tiles over
      furniture and ceiling. Then the picture is left exactly as it is.
    */
    /* How far the plane's own points move — the frame corners may sit far from any of them. */
    const hm = homOf(r.p, rw, rh)
    const moves: number[] = []
    for (let q = 0; q < pts.length; q += 2) {
      if (planeR[pts[q + 1]! * rw + pts[q]!] !== k) continue
      const [u, v] = apply(hm, pts[q]!, pts[q + 1]!)
      moves.push(Math.hypot(u - pts[q]!, v - pts[q + 1]!) / rw)
    }
    moves.sort((a, b) => a - b)
    const drift = moves.length ? moves[moves.length - 1]! : 0
    const drift90 = moves.length ? moves[Math.floor(moves.length * 0.9)]! : 0
    drifts[k] = [Math.round(drift * 1000) / 1000, Math.round(drift90 * 1000) / 1000]
    /* With masks the WALLS decide (where corners are); the floor outline a vision model draws is rougher. */
    const bar = maskR && surfaceKind(k) === 1 ? Math.min(minFit, 0.8) : minFit
    /*
      THE LAYOUT'S OWN FRAME FIRST. The camera is fixed (ai/tileStage.ts) and
      a model that kept the layout keeps the planes where they were — so "no
      correction" is the natural answer, and it cannot slide. A fitted frame
      CAN slide along a flat, evenly tiled wall (its score cannot tell), which
      used to read as a 5–10 % drift and threw away walls that lined up
      perfectly. The fitted frame is used only when it is confident, does not
      drift, and beats the layout's own frame; otherwise the layout's own
      frame is used if IT passes; otherwise the plane is left as drawn.
    */
    const still = global.p.map(() => 0)
    const stillScore = agreement(k, homOf(still, rw, rh))
    const fittedOk = r.score >= bar && drift <= maxDrift
    const useStill = stillScore >= bar && (!fittedOk || stillScore >= r.score - 0.01)
    if (!fittedOk && !useStill) {
      fit[k] = -Math.abs(fit[k]!)
      /* Kept for the side-wall second chance below: its best frame and score. */
      const cand = stillScore >= r.score || drift > maxDrift ? { p: still, score: stillScore } : { p: r.p, score: r.score }
      nearMiss.set(k, cand)
      continue
    }
    if (useStill) { r = { p: still, score: stillScore }; fit[k] = Math.round(stillScore * 1000) / 1000 }
    /* The corner test reads which picture walls this plane landed on — from the frame actually used. */
    else agreement(k, homOf(r.p, rw, rh))
    /* Registration was at 480 px: scale the homography up to the picture. */
    const small = homOf(r.p, rw, rh)
    const S = [R, 0, 0, 0, R, 0, 0, 0, 1], Si = [1 / R, 0, 0, 0, 1 / R, 0, 0, 0, 1]
    homs.set(k, mul(mul(Si, small), S))
  }
  /*
    ANCHORED ON THE BACK WALL THE MASKS FOUND. A model sometimes moves the
    camera in or stretches the frame — the back wall then fills more of the
    picture than the layout's (a Nov 2026 bathroom: 3–75 % of the height
    against 11–67 %). The search above only looks for a small correction, so
    every plane failed, and the picture kept the AI's own invented tiles.
    The vision model's back wall gives the answer directly: its outline
    against the layout's back wall is a scale and a shift on each axis, which
    for this level, square-on camera carries every plane with it. Each plane
    that failed is tried on that frame and kept ONLY if the masks confirm it
    (the same bar as above) — a frame the masks do not agree with is refused.
  */
  if (maskR && homs.size < Object.keys(fit).length) {
    const box = (pred: (i: number) => boolean) => {
      let x0 = rw, y0 = rh, x1 = -1, y1 = -1, n = 0
      for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
        if (!pred(y * rw + x)) continue
        n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
      }
      return n > 200 ? { x0, y0, x1, y1 } : null
    }
    const lay = box((i) => planeR[i] === 3)
    let pic: ReturnType<typeof box> = null, best = Infinity
    const ids = new Set<number>()
    for (let i = 0; i < rw * rh; i++) if (maskR[i]! >= 10) ids.add(maskR[i]!)
    for (const id of ids) {
      const b = box((i) => maskR[i] === id)
      if (!b || !lay) continue
      /* The picture wall that sits where the layout's back wall does, at about its width. */
      const d = Math.abs((b.x0 + b.x1) / 2 - (lay.x0 + lay.x1) / 2) / rw + Math.abs((b.x1 - b.x0) - (lay.x1 - lay.x0)) / rw
      if (d < best) { best = d; pic = b }
    }
    if (lay && pic && best < 0.25) {
      const sx = (pic.x1 - pic.x0) / Math.max(1, lay.x1 - lay.x0), sy = (pic.y1 - pic.y0) / Math.max(1, lay.y1 - lay.y0)
      if (sx > 0.7 && sx < 1.45 && sy > 0.7 && sy < 1.6) {
        const small: Mat = [sx, 0, pic.x0 - lay.x0 * sx, 0, sy, pic.y0 - lay.y0 * sy, 0, 0, 1]
        const S = [R, 0, 0, 0, R, 0, 0, 0, 1], Si = [1 / R, 0, 0, 0, 1 / R, 0, 0, 0, 1]
        for (const k of Object.keys(fit).map(Number)) {
          if (homs.has(k)) continue
          const score = agreement(k, small)
          const bar = surfaceKind(k) === 1 ? Math.min(minFit, 0.8) : minFit
          if (score >= bar) { homs.set(k, mul(mul(Si, small), S)); fit[k] = Math.round(score * 1000) / 1000; anchoredOn = { sx: Math.round(sx * 1000) / 1000, sy: Math.round(sy * 1000) / 1000 } }
        }
      }
    }
  }
  /*
    THE ANCHORS DECIDE, NOT EVERY PLANE ALIKE. The floor and the back wall are
    where the room's frame is; when both line up, the room is the layout's
    room. A SIDE wall then needs 0.85 rather than 0.9 (its outline is the one
    a vision model draws roughest, cut by a shower screen or a window), and a
    side wall below even that is left as the model drew it and NAMED — rather
    than the whole room losing its true tiles over one plane, as a Nov 2026
    bathroom did at 0.884 on its left wall.
  */
  const anchorsOk = [1, 3].every((k) => !(k in fit) || homs.has(k))
  const leftAsDrawn: number[] = []
  if (anchorsOk && homs.size > 0) {
    const S = [R, 0, 0, 0, R, 0, 0, 0, 1], Si = [1 / R, 0, 0, 0, 1 / R, 0, 0, 0, 1]
    for (const k of Object.keys(fit).map(Number)) {
      if (homs.has(k) || k === 1 || k === 3) continue
      const c = nearMiss.get(k)
      if (c && c.score >= 0.85) {
        agreement(k, homOf(c.p, rw, rh))
        homs.set(k, mul(mul(Si, homOf(c.p, rw, rh)), S)); fit[k] = Math.round(c.score * 1000) / 1000
      } else leftAsDrawn.push(k)
    }
  }
  if (anchorsOk && homs.size > 0 && leftAsDrawn.length) {
    for (const k of leftAsDrawn) delete fit[k]
    partialNote = `${leftAsDrawn.map((k) => ({ 4: 'left wall', 5: 'right wall' } as Record<number, string>)[k] ?? `plane ${k}`).join(' and ')} left as drawn (did not line up)`
  }
  if (homs.size === 0 || homs.size < Object.keys(fit).length) return { ...asIs((homs.size ? 'not every tiled plane lined up — left as drawn' : 'no plane lined up well enough') + ` (drift max/p90 ${JSON.stringify(drifts)})`), fit }
  /*
    THE CORNER TEST. Every wall the vision model outlined must lie inside ONE
    wall of the layout. A model that split a flat wall in two (at a window,
    say) still passes; a picture whose corner is elsewhere than the layout's
    has a wall that spans two layout walls, and is left as drawn.
  */
  /* Which layout wall each outlined picture wall mostly lies on — used pixel by pixel below. */
  const ownerOf = new Map<number, number>()
  if (maskR) {
    const byId = new Map<number, Map<number, number>>()
    for (const [key, n] of wallHits) {
      const [id, k] = key.split(':').map(Number) as [number, number]
      if (!homs.has(k)) continue
      if (!byId.has(id)) byId.set(id, new Map())
      byId.get(id)!.set(k, n)
    }
    /*
      A vision model's outline is a rough polygon: around a corner it takes in
      a strip of the next wall, so "90 % inside one wall" threw away pictures
      whose corners were exactly right. Now each outlined wall is OWNED by the
      layout wall it mostly lies on, and the true tile is painted only where
      owner and layout agree (kindFits) — a strip over the corner just keeps
      the model's own pixels. Only a wall split badly (its best layout wall
      under 75 %) means the corner really moved, and the picture is left as is.
    */
    for (const [id, planes] of byId) {
      let total = 0, top = 0, owner = 0
      for (const [k, n] of planes) { total += n; if (n > top) { top = n; owner = k } }
      if (total >= 40 && top / total < 0.75) {
        return { ...asIs(`a wall in the picture spans two walls of the layout (${Math.round((top / total) * 100)}% on one) — the corner moved, left as drawn`), fit }
      }
      ownerOf.set(id, owner)
    }
  }

  /* ---- 2. the true tiles, carried onto the picture, plane by plane */
  const expected = new Float32Array(N * 3)
  const covered = new Uint8Array(N)
  for (const [k, m] of homs) {
    const inv = invert(m)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const o = y * W + x
      if (covered[o]) continue
      const [lx, ly] = apply(inv, x + 0.5, y + 0.5)
      const ix = Math.round(lx - 0.5), iy = Math.round(ly - 0.5)
      if (ix < 0 || iy < 0 || ix >= W || iy >= H) continue
      const li = iy * W + ix
      if (layers.plane[li] !== k || !layers.surface[li]) continue
      /* Bilinear on the true albedo. */
      const fx = lx - 0.5, fy = ly - 0.5
      const x0 = Math.max(0, Math.min(W - 2, Math.floor(fx))), y0 = Math.max(0, Math.min(H - 2, Math.floor(fy)))
      const ax = Math.min(1, Math.max(0, fx - x0)), ay = Math.min(1, Math.max(0, fy - y0))
      for (let c = 0; c < 3; c++) {
        const p00 = layers.albedo[(y0 * W + x0) * 3 + c]!, p01 = layers.albedo[(y0 * W + x0 + 1) * 3 + c]!
        const p10 = layers.albedo[((y0 + 1) * W + x0) * 3 + c]!, p11 = layers.albedo[((y0 + 1) * W + x0 + 1) * 3 + c]!
        expected[o * 3 + c] = p00 * (1 - ax) * (1 - ay) + p01 * ax * (1 - ay) + p10 * (1 - ax) * ay + p11 * ax * ay
      }
      covered[o] = k
    }
  }
  /*
    THE OUTLINE MUST BE THE WALL. A plane that lines up is painted only where
    the vision model labelled it — so an outline that is NOT that wall paints
    a fragment of it: the model once drew a right wall as a thin diagonal
    wedge round its window (Nov 2026 living room), and the true marble went on
    in a diagonal band like a sunbeam, across the window frame and onto the
    floor. So each plane's outline must cover most of it — the share of the
    plane, as it lies in the picture, labelled as that surface or as an object
    standing on it. Under OUTLINED_MIN the plane keeps the AI's own drawing,
    whole, and the history says why.
  */
  const OUTLINED_MIN = 0.6
  const outlined: Record<number, number> = {}
  if (opts.masks) {
    const total = new Map<number, number>(), labelled = new Map<number, number>()
    for (let i = 0; i < N; i++) {
      const k = covered[i]!
      if (!k) continue
      total.set(k, (total.get(k) ?? 0) + 1)
      const m = opts.masks[i]!
      const mine = m === 3 || (k === 1 ? m === 1 : m >= 10 && (!ownerOf.has(m) || ownerOf.get(m) === k))
      if (mine) labelled.set(k, (labelled.get(k) ?? 0) + 1)
    }
    const dropped: string[] = []
    for (const [k, n] of total) {
      const share = (labelled.get(k) ?? 0) / n
      outlined[k] = Math.round(share * 1000) / 1000
      /* Only planes big enough to matter: a sliver of a side wall at the picture's edge is judged by the masks alone. */
      if (n < N * 0.01 || share >= OUTLINED_MIN) continue
      for (let i = 0; i < N; i++) if (covered[i] === k) covered[i] = 0
      dropped.push(`${({ 1: 'floor', 3: 'back wall', 4: 'left wall', 5: 'right wall' } as Record<number, string>)[k] ?? `plane ${k}`} (outlined on ${Math.round(share * 100)}% of it)`)
    }
    if (dropped.length) partialNote = [partialNote, `${dropped.join(' and ')} left as drawn — the vision model's outline was not that surface`].filter(Boolean).join('; ')
  }

  ms.match = Date.now() - tStart
  let tStep = Date.now()
  /* ---- 3. the picture's own light, at a scale coarser than any pattern */
  const expL = new Float32Array(N)
  for (let i = 0; i < N; i++) expL[i] = covered[i] ? lumOf(expected, i) : 0
  const cov = new Float32Array(N)
  for (let i = 0; i < N; i++) cov[i] = covered[i] ? 1 : 0
  const LIGHT = Math.max(12, Math.round(W / 40))
  const bc = blur(cov, W, H, LIGHT)
  const bp = blur(Float32Array.from(picL, (v, i) => (covered[i] ? v : 0)), W, H, LIGHT)
  const be = blur(expL, W, H, LIGHT)

  /*
    ---- 4. what is tile and what is not.

    Compared at a scale COARSER than any print (one or two tiles across), where
    a tile — drawn right or wrong — is its average colour and a little texture.
    A model's wrong checker and the true checker then look alike, so the wrong
    one is repainted; a grey bed, a green plant or a white window does not look
    like a beige-and-black floor, so it is left as drawn.
  */
  const MID = Math.max(8, Math.round(W / 70))
  const chan = (src: Buffer | Float32Array, c: number) => Float32Array.from({ length: N }, (_, i) => src[i * 3 + c]!)
  const pr = blur(chan(picture.data, 0), W, H, MID), pg = blur(chan(picture.data, 1), W, H, MID), pb = blur(chan(picture.data, 2), W, H, MID)
  const shade = new Float32Array(N)
  for (let i = 0; i < N; i++) shade[i] = covered[i] && be[i]! > 1 && bc[i]! > 0.2 ? Math.min(3, Math.max(0.2, bp[i]! / be[i]!)) : 1
  const er = blur(Float32Array.from({ length: N }, (_, i) => expected[i * 3]! * shade[i]!), W, H, MID)
  const eg = blur(Float32Array.from({ length: N }, (_, i) => expected[i * 3 + 1]! * shade[i]!), W, H, MID)
  const eb = blur(Float32Array.from({ length: N }, (_, i) => expected[i * 3 + 2]! * shade[i]!), W, H, MID)
  /* Texture: local contrast of each, at the scale of a tile's print. */
  const sq = (a: Float32Array) => Float32Array.from(a, (v) => v * v)
  const eL = Float32Array.from({ length: N }, (_, i) => lumOf(expected, i) * shade[i]!)
  const pm = blur(picL, W, H, MID), em = blur(eL, W, H, MID)
  const pv = blur(sq(picL), W, H, MID), ev = blur(sq(eL), W, H, MID)
  const COLOUR = 38, TEX = 3.5
  /*
    And at a FINE scale, the HUE: a tile's colours (black and beige, say) share
    a warmth that a blue-grey duvet or a green leaf does not, whatever their
    brightness. This keeps the coarse test from eating the edges of furniture.
  */
  const FINE = Math.max(1.5, W / 900)
  const fr = blur(chan(picture.data, 0), W, H, FINE), fg = blur(chan(picture.data, 1), W, H, FINE), fb = blur(chan(picture.data, 2), W, H, FINE)
  const hue = (r: number, g: number, b: number) => { const l = (r + g + b) / 3 + 25; return [(r - g) / l, (g - b) / l] as const }
  /* The tile's own hue spread, measured once per plane from the true face. */
  const spread = new Map<number, { h1: number; h2: number; r1: number; r2: number }>()
  for (const k of homs.keys()) {
    let s1 = 0, s2 = 0, q1 = 0, q2 = 0, n = 0
    for (let i = 0; i < N; i += 7) {
      if (covered[i] !== k) continue
      const [a, b] = hue(expected[i * 3]!, expected[i * 3 + 1]!, expected[i * 3 + 2]!)
      s1 += a; s2 += b; q1 += a * a; q2 += b * b; n++
    }
    if (!n) continue
    const m1 = s1 / n, m2 = s2 / n
    spread.set(k, { h1: m1, h2: m2, r1: Math.sqrt(Math.max(0, q1 / n - m1 * m1)), r2: Math.sqrt(Math.max(0, q2 / n - m2 * m2)) })
  }
  /* Objects from the masks, widened a few pixels: an outline drawn a little tight never lets a tile onto a bed. */
  /* Glass (class 4) is not an object here: the wall behind it is painted. Its edges are protected below. */
  const glass = opts.classes && opts.masks ? Uint8Array.from(opts.classes, (v, i) => (v === 4 && opts.masks![i] === 3 ? 1 : 0)) : null
  const objectNear = opts.masks ? blur(Float32Array.from(opts.masks, (v, i) => (v === 3 && !glass?.[i] ? 1 : 0)), W, H, Math.max(5, W / 200)) : null
  /*
    PROTECTED OBJECTS — mirrors, glass, windows, doors, screens, chrome — are
    never painted: their outline plus a band (~10 px at the model's size,
    ~30 at 4K — a vision outline sits a few pixels inside a mirror's real rim),
    not by the rescue below, not by feathering, and every outline
    pixel is verified untouched afterwards. The band was wide at first (~27 px,
    ~80 at 4K) and left a visible ring of the AI's own wall round every mirror
    (Nov 2026 benchmark, round mirror); beyond the band, the ordinary object
    margin and its surface-colour rescue apply as for any object.
  */
  const cls = opts.classes && opts.masks ? opts.classes : null
  const protectedNear = cls ? blur(Float32Array.from(cls, (v, i) => (v === 2 && opts.masks![i] === 3 ? 1 : 0)), W, H, Math.max(4, W / 250)) : null
  /* A glass pane's own EDGES (where its outline meets the room) are protected: that is where the pane and its frame show. */
  const glassSoft = glass ? blur(Float32Array.from(glass), W, H, Math.max(2, W / 500)) : null
  const glassEdge = (i: number) => !!glassSoft && glassSoft[i]! > 0.04 && glassSoft[i]! < 0.96
  const isProtected = (i: number) => (!!protectedNear && protectedNear[i]! > 0.02) || glassEdge(i)
  const isGlass = (i: number) => !!glass && glass[i] === 1
  /*
    An object outline from the vision model is a polygon drawn a little wide:
    around a plant or a frame it takes in some wall. The picture's own surface
    colour there is estimated from just outside the outline (a normalised blur
    of the surface pixels), and a pixel in the SAFETY MARGIN around an outline
    that looks like that surface — not like the object — is tile after all.
    (This was computed but never applied, so every object kept a band of the
    AI's own tiles around it: rectangular halos of wrong-size pennies around a
    TV and a plant.) Inside an object's own outline nothing is ever painted —
    a black TV on a black penny wall must stay a TV.
  */
  let surfaceLike: Uint8Array | null = null
  if (opts.masks) {
    const S = Math.max(8, W / 80)
    const wsurf = Float32Array.from(opts.masks, (v) => (v === 1 || v >= 10 ? 1 : 0))
    const den = blur(wsurf, W, H, S)
    const est = [0, 1, 2].map((c) => {
      const num = blur(Float32Array.from({ length: N }, (_, i) => picture.data[i * 3 + c]! * wsurf[i]!), W, H, S)
      for (let i = 0; i < N; i++) num[i] = den[i]! > 0.05 ? num[i]! / den[i]! : -999
      return num
    })
    const fine = [0, 1, 2].map((c) => blur(Float32Array.from({ length: N }, (_, i) => picture.data[i * 3 + c]!), W, H, 2))
    /*
      And its TEXTURE: how busy the picture is at the scale of a tile's print,
      here and on the surface around. Inside an outline a pixel must match
      both — the busy penny wall between a plant's leaves does, a flat black TV
      on that same black wall does not, though their colours are alike.
    */
    const sq = Float32Array.from({ length: N }, (_, i) => picL[i]! * picL[i]!)
    const m1 = blur(picL, W, H, 2), m2 = blur(sq, W, H, 2)
    const busy = Float32Array.from({ length: N }, (_, i) => Math.sqrt(Math.max(0, m2[i]! - m1[i]! * m1[i]!)))
    const busyNum = blur(Float32Array.from({ length: N }, (_, i) => busy[i]! * wsurf[i]!), W, H, S)
    surfaceLike = new Uint8Array(N)
    for (let i = 0; i < N; i++) {
      if (objectNear![i]! <= 0.01) continue
      /* Never near a mirror or glass — a reflection of the wall looks exactly like the wall. */
      if (isProtected(i)) continue
      const inside = opts.masks[i] === 3
      /* Inside an outline only for SPARSE objects (a plant's gaps); never inside a solid or unknown one. */
      if (inside && (!cls || cls[i] !== 3)) continue
      if (inside) {
        const want = den[i]! > 0.05 ? busyNum[i]! / den[i]! : -1
        if (want < 3 || Math.abs(busy[i]! - want) > Math.max(3, want * 0.35)) continue
      }
      /* Walls only: a patterned floor averages to a grey a rug can match. */
      if (covered[i] === 1) continue
      if (est[0]![i]! < -900) continue
      const d = Math.hypot(fine[0]![i]! - est[0]![i]!, fine[1]![i]! - est[1]![i]!, fine[2]![i]! - est[2]![i]!)
      if (d < (inside ? 14 : 20)) surfaceLike[i] = 1
    }
    /* Whole patches only, never stray pixels inside an object. */
    const m = blur(Float32Array.from(surfaceLike), W, H, 3)
    for (let i = 0; i < N; i++) surfaceLike[i] = m[i]! > 0.75 ? 1 : 0
  }
  /*
    The tile goes only onto its OWN kind of surface: a layout wall that reaches
    past the picture's floor line never paints wall tile onto the floor, and the
    other way round. Where the masks saw nothing (0) — and that is where the
    CEILING is, which the masks never label — nothing is painted: trusting the
    layout there let a wall tile run up over the ceiling line in a smeared band
    wherever the model's ceiling sat a little lower than the layout's.
  */
  const kindFits = (i: number) => {
    const m = opts.masks![i]!
    if (m === 0) return false
    if (m === 3) return true
    if (surfaceKind(covered[i]!) === 1) return m === 1
    /* A wall pixel: the picture wall here must belong to THIS layout wall. */
    return m >= 10 && (!ownerOf.has(m) || ownerOf.get(m) === covered[i])
  }
  /*
    THE HUE TEST ON A WALL APPLIES ONLY NEAR AN OBJECT. With masks, the hue
    test is there to spare the edge of a sofa or a frame that its outline drew
    a little tight — so on walls it applies within a ring round the outlined
    objects. Out on open wall, where the vision model saw wall and nothing
    else, the masks decide: a pixel the AI drew in another colour there is
    its own reflection or glare on the glaze, and the true tile goes on, with
    that glare carried over as LIGHT (below) — never as the AI's own tiles.

    (Nov 2026, emerald metro TV wall: the AI drew a window's reflection as a
    white streak down the glossy wall; the masks rightly called it wall, but
    its white failed the hue test, so the AI's own white, differently-laid
    tiles were kept in a feathered patch beside the true ones. Reproduced in
    the controlled 2K test.) Floors keep the hue test everywhere: a rug or a
    mat the outlines missed is far likelier there than glare.
  */
  const hueZone = opts.masks ? blur(Float32Array.from(opts.masks, (v) => (v === 3 ? 1 : 0)), W, H, Math.max(8, W / 100)) : null
  /*
    BUT ONLY GLARE IS OVERRULED — never an object the masks missed. Glare only
    ADDS light: under it the picture is brighter than the tile in every
    channel, by a near-white amount (as a screen: 1 − (1 − pic) / (1 − tile)
    alike in R, G and B), and the tile's joints still show through it. A TV
    the vision model did not outline is darker than the tile; a flat white
    panel shows no joints; a wooden shelf adds orange, not white. Those keep
    the hue test and are left as drawn. (Live 2K run, Nov 2026: the masks
    missed a TV on the emerald wall and the unconditioned rule tiled over it.)
  */
  /* Fine texture of the picture and of the true tile (a few pixels wide): flat upholstery against a busy mosaic, even near its edge. */
  const fineBusy = opts.masks ? (() => {
    const sd = (src: Float32Array) => { const a = blur(src, W, H, 3), b = blur(Float32Array.from(src, (v) => v * v), W, H, 3); return Float32Array.from(a, (v, i) => Math.sqrt(Math.max(0, b[i]! - v * v))) }
    return { pic: sd(picL), tile: sd(Float32Array.from({ length: N }, (_, i) => lumOf(expected, i))) }
  })() : null
  let glareAt: Uint8Array | null = null
  if (hueZone) {
    const S = Math.max(3, W / 300)
    const localStd = (src: Float32Array) => {
      const m1 = blur(src, W, H, S), m2 = blur(Float32Array.from(src, (v) => v * v), W, H, S)
      return Float32Array.from(m1, (v, i) => Math.sqrt(Math.max(0, m2[i]! - v * v)))
    }
    /*
      Against the tile as the LAYOUT lit it — not as lit by the local light
      ratio, which the glare itself inflates (a white streak made the emerald
      tile "expected" nearly as bright as the streak in green).
    */
    const xr = blur(chan(expected, 0), W, H, MID), xg = blur(chan(expected, 1), W, H, MID), xb = blur(chan(expected, 2), W, H, MID)
    /* Candidates: open-wall pixels that fail the hue test and are the tile with white light added. */
    const hueOkAt = new Uint8Array(N), cand = new Uint8Array(N)
    for (let i = 0; i < N; i++) {
      if (!covered[i] || surfaceKind(covered[i]!) === 1) continue
      const sp = spread.get(covered[i]!)
      const [a, b] = hue(fr[i]!, fg[i]!, fb[i]!)
      if (!sp || Math.hypot((a - sp.h1) / (sp.r1 + 0.06), (b - sp.h2) / (sp.r2 + 0.06)) < 3) { hueOkAt[i] = 1; continue }
      const lr = 1 - (255 - fr[i]!) / Math.max(1, 255 - xr[i]!)
      const lg = 1 - (255 - fg[i]!) / Math.max(1, 255 - xg[i]!)
      const lb = 1 - (255 - fb[i]!) / Math.max(1, 255 - xb[i]!)
      const lo = Math.min(lr, lg, lb), hi = Math.max(lr, lg, lb)
      if (lo > 0.08 && hi - lo < 0.25) cand[i] = 1
    }
    /*
      Joints through it — the deciding test, measured in the region's
      INTERIOR. Thin lines are dropped first (an opening): the wall's own pale
      grout looks just as "bright and neutral" against emerald. The region's
      thin gaps are then closed, so the dark joints running through a glare
      streak belong to it. Texture is read only a few pixels inside it, past
      its soft rim (where any bright blob blends into the green and would look
      busy), and a region found textured there is glare to its rim. A flat
      white panel is flat inside, so none of it is. Verified on the live run
      whose TV the masks missed (kept) and on Test B's glare (painted).
    */
    const grow = (m: Float32Array, at: number, s = 2) => Float32Array.from(blur(m, W, H, s), (v) => (v > at ? 1 : 0))
    const opened = grow(grow(Float32Array.from(cand), 0.85), 0.15)
    /* Its own pixels only: a pixel the colour of the tile (the wall round it) never counts; the grey joints inside glare do. */
    const region = Float32Array.from(grow(grow(opened, 0.15), 0.85), (v, i) => (v && !hueOkAt[i] ? 1 : 0))
    /* ~3 px in from its edge: past the 2–3 px rim that the fine blur blends into the green, while a 10 px streak keeps a core. */
    const core = grow(region, 0.95, 1.5)
    const rw = blur(core, W, H, S)
    const r1 = blur(Float32Array.from({ length: N }, (_, i) => picL[i]! * core[i]!), W, H, S)
    const r2 = blur(Float32Array.from({ length: N }, (_, i) => picL[i]! * picL[i]! * core[i]!), W, H, S)
    const busyTile = localStd(Float32Array.from({ length: N }, (_, i) => lumOf(expected, i)))
    const seed = new Float32Array(N)
    for (let i = 0; i < N; i++) {
      if (!core[i] || rw[i]! < 0.05) continue
      const m = r1[i]! / rw[i]!, busy = Math.sqrt(Math.max(0, r2[i]! / rw[i]! - m * m))
      if (busy >= Math.max(3, 0.35 * busyTile[i]!)) seed[i] = 1
    }
    /* Back out to the rim: within reach of a textured core, inside the region, and itself glare-coloured. */
    const reach = blur(seed, W, H, S * 2.5)
    glareAt = new Uint8Array(N)
    for (let i = 0; i < N; i++) if (cand[i] && region[i] && reach[i]! > 0.02) glareAt[i] = 1
  }
  /** Open-wall pixels whose colour was the AI's glare, not the tile: painted, and counted. */
  const foreign = new Uint8Array(N)
  let nForeign = 0
  const keep = new Float32Array(N) // 1 = the true tile goes here
  let nCov = 0, nObj = 0, nKind = 0, nHue = 0
  for (let i = 0; i < N; i++) {
    if (!covered[i]) continue
    nCov++
    const d = Math.hypot(pr[i]! - er[i]!, pg[i]! - eg[i]!, pb[i]! - eb[i]!)
    const ps = Math.sqrt(Math.max(0, pv[i]! - pm[i]! * pm[i]!)), es = Math.sqrt(Math.max(0, ev[i]! - em[i]! * em[i]!))
    const ratio = (ps + 4) / (es + 4)
    const colourOk = d < COLOUR
    const textureOk = ratio < TEX && ratio > 1 / TEX
    const sp = spread.get(covered[i]!)
    const [a, b] = hue(fr[i]!, fg[i]!, fb[i]!)
    const hueOk = !sp || Math.hypot((a - sp.h1) / (sp.r1 + 0.06), (b - sp.h2) / (sp.r2 + 0.06)) < 3
    /* With masks: tile goes only where the vision model saw THIS kind of surface, never an object. */
    const nearObject = (!!objectNear && objectNear[i]! > 0.01 && !surfaceLike?.[i]) || isProtected(i)
    /* Open wall: a wall pixel clear of every outlined object by the hue ring — and there, only glare is overruled. */
    const openWall = !!hueZone && surfaceKind(covered[i]!) !== 1 && hueZone[i]! <= 0.01
    const glare = openWall && !hueOk && !!glareAt?.[i]
    /*
      FURNITURE THE OUTLINES MISSED. A multicolour tile (orange, brown and
      beige hexagons) has so wide a hue that a beige sofa arm passes the hue
      test — and the vision model's sofa outline had left that arm out, so the
      wall tile went over it (Nov 2026 living room). A pixel far from the
      tile's colour at the scale of a tile AND unlike it in texture is not a
      redrawn tile (the AI's own tile, even in the wrong colour, is still busy
      like a tile): it is something standing there, and is left as drawn.
    */
    const flat = !!fineBusy && fineBusy.pic[i]! + 2 < 0.4 * (fineBusy.tile[i]! + 2)
    const unlike = ((d > COLOUR * 1.8 && !textureOk) || (d > COLOUR && flat)) && !glare && !isGlass(i)
    keep[i] = opts.masks ? (nearObject ? 0 : !kindFits(i) ? 0 : unlike ? 0 : hueOk || isGlass(i) || glare ? 1 : 0) : colourOk && textureOk && hueOk ? 1 : 0
    if (opts.masks && keep[i] && !hueOk && !isGlass(i)) { foreign[i] = 1; nForeign++ }
    if (opts.masks && !keep[i]) { if (nearObject) nObj++; else if (!kindFits(i)) nKind++; else nHue++ }
  }
  const skipped = nCov ? { object: Math.round((nObj / nCov) * 1000) / 1000, surface: Math.round((nKind / nCov) * 1000) / 1000, colour: Math.round((nHue / nCov) * 1000) / 1000 } : undefined
  /* Clean the mask: a majority over a small window, then a soft edge. */
  const clean = blur(keep, W, H, Math.max(3, Math.round(W / 400)))
  for (let i = 0; i < N; i++) keep[i] = clean[i]! > 0.6 ? 1 : 0
  const soft = blur(keep, W, H, 2)
  ms.classify = Date.now() - tStep; tStep = Date.now()

  /*
    THE PICTURE'S LIGHT — DESIGN-SAFE.

    The light is what the AI's picture has that the true tile does not: the
    ratio picture ÷ true tile. Measured at the scale of one or two tiles (as it
    was), that ratio IS the AI's own tile wherever the AI drew a different one —
    a white cell where the real tile is black penny reads as "bright light",
    and the real terrazzo beneath was blown out to plain white. So:

      ROOM SCALE   the light is measured over several tiles (W/12), where any
                   pattern — a checker, a print, a mix — averages out and only
                   the room's light (window side brighter, far corner darker)
                   is left. Per colour, so warm and cool light keep their cast.
      BOUNDED      0.45–1.6×, so no light can turn a tile into another colour.
      NO CLIPPING  a soft knee above 228: a white tile's speckles and veins
                   stay visible instead of saturating to 255.
      REFLECTIONS  a reflection (window, lamp sheen) is added back ONLY where
                   the AI's picture already agrees with the true tile there —
                   so the AI's own differently-drawn tiles can never be pasted
                   in as "glare" — and screened on, never added past white.

    Measured only on visible surface, and only where the picture really shows
    that surface, so a white duvet or a bright ceiling never lights a tile.
  */
  /*
    The room's light is read from the surface WITHOUT the AI's glare (the
    open-wall pixels painted over it, above): a white streak would otherwise
    brighten the tiles for a tile or two round it. Where a whole stretch of
    wall is glare — nothing clean within reach — the light is read from it
    after all, as before, rather than not at all.
  */
  const lightBase = (i: number) => covered[i] && (!objectNear || objectNear[i]! <= 0.01) && !isProtected(i) && (!opts.masks || kindFits(i))
  const lightW = Float32Array.from({ length: N }, (_, i) => (lightBase(i) && !foreign[i] ? 1 : 0))
  const ROOM = Math.max(LIGHT * 2, Math.round(W / 12))
  const roomShade = (weights: Float32Array, wsum: Float32Array) => [0, 1, 2].map((c) => {
    const p = blur(Float32Array.from({ length: N }, (_, i) => picture.data[i * 3 + c]! * weights[i]!), W, H, ROOM)
    const e = blur(Float32Array.from({ length: N }, (_, i) => expected[i * 3 + c]! * weights[i]!), W, H, ROOM)
    for (let i = 0; i < N; i++) p[i] = wsum[i]! > 0.05 && e[i]! > 1 ? Math.min(1.6, Math.max(0.45, p[i]! / e[i]!)) : 1
    return p
  })
  const lw = blur(lightW, W, H, ROOM)
  const shadeC = roomShade(lightW, lw)
  if (nForeign) {
    const looseW = Float32Array.from({ length: N }, (_, i) => (lightBase(i) ? 1 : 0))
    const lwLoose = blur(looseW, W, H, ROOM)
    let needed = false
    for (let i = 0; i < N && !needed; i++) needed = !!covered[i] && lw[i]! <= 0.05 && lwLoose[i]! > 0.05
    if (needed) {
      const loose = roomShade(looseW, lwLoose)
      for (let i = 0; i < N; i++) if (lw[i]! <= 0.05 && lwLoose[i]! > 0.05) for (let c = 0; c < 3; c++) shadeC[c]![i] = loose[c]![i]!
    }
  }

  /*
    SHADOWS BY THE FURNITURE. The room's light is read over several tiles, so
    the soft shadow a TV or a sofa casts on its wall was lost: the true tile
    went on at full brightness right up to the object's outline, where the
    AI's own shadowed wall is kept — a hard dark silhouette beside every
    object (Nov 2026 living room, left of the TV: tile painted at 105, the AI's
    shadow kept at 60). Near objects, the AI's own surface brightness just
    outside each outline, relative to the true tile and to the room's light,
    is carried onto the true tile — darker down to 0.4×, lighter up to 1.15× —
    read a few pixels wide and smoothed, so it is the object's soft shadow on
    the true tiles and meets the kept band without a seam. Away from objects
    nothing changes.
  */
  if (opts.masks && objectNear) {
    const LS = Math.max(6, W / 140)
    const surfW = Float32Array.from({ length: N }, (_, i) => (lightW[i]! ? 1 : 0))
    const wl = blur(surfW, W, H, LS)
    const pl = blur(Float32Array.from({ length: N }, (_, i) => picL[i]! * surfW[i]!), W, H, LS)
    const el = blur(Float32Array.from({ length: N }, (_, i) => lumOf(expected, i) * surfW[i]!), W, H, LS)
    /* The local light against the room's, where there is surface to read it from… */
    const f = new Float32Array(N), fv = new Float32Array(N)
    for (let i = 0; i < N; i++) {
      if (!covered[i] || wl[i]! < 0.1 || el[i]! < 1) continue
      const room = 0.299 * shadeC[0]![i]! + 0.587 * shadeC[1]![i]! + 0.114 * shadeC[2]![i]!
      f[i] = Math.min(1.15, Math.max(0.4, pl[i]! / el[i]! / Math.max(0.05, room))); fv[i] = 1
    }
    /* …carried into the band round each outline, where the AI's own pixels begin, and smoothed. */
    const fs = blur(Float32Array.from({ length: N }, (_, i) => f[i]! * fv[i]!), W, H, LS * 2), fw = blur(fv, W, H, LS * 2)
    /* Out to about W/12 from an outline (~100 px at 1264): a cast shadow reaches that far, a contact shadow less. */
    const near = blur(Float32Array.from(opts.masks, (v) => (v === 3 ? 1 : 0)), W, H, Math.max(16, W / 30))
    for (let i = 0; i < N; i++) {
      if (!covered[i] || fw[i]! < 0.05) continue
      const w = Math.min(1, near[i]! * 6)
      if (w <= 0) continue
      const g = 1 + w * (fs[i]! / fw[i]! - 1)
      for (let c = 0; c < 3; c++) shadeC[c]![i] = shadeC[c]![i]! * g
    }
  }

  const HL = Math.max(4, Math.round(W / 160))
  const picBroad = blur(Float32Array.from({ length: N }, (_, i) => picL[i]! * lightW[i]!), W, H, HL)
  const wBroad = blur(lightW, W, H, HL)
  const picRoom = blur(Float32Array.from({ length: N }, (_, i) => picL[i]! * lightW[i]!), W, H, ROOM)
  const highlight = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    if (wBroad[i]! < 0.3 || lw[i]! < 0.05) continue
    /* Only where the AI's tile looks like the true tile (colour at the scale of a tile's print) — or behind glass, whose reflections ARE the highlight. */
    const agrees = Math.hypot(pr[i]! - er[i]!, pg[i]! - eg[i]!, pb[i]! - eb[i]!) < COLOUR * 0.8
    if (!agrees && !isGlass(i)) continue
    highlight[i] = Math.min(60, Math.max(0, picBroad[i]! / wBroad[i]! - picRoom[i]! / lw[i]! - 10))
  }
  /*
    THE GLARE, KEPT AS LIGHT. Over the open-wall pixels the true tile now
    covers, the AI's reflection is carried across as a highlight: how much
    brighter the AI drew it than the room's light there, bounded like any
    reflection (60) and screened on, so the true pattern and joints show
    through it. Softened at its edge by the same broad scale, so it reads as
    a sheen on the glaze, not a pasted shape.
  */
  if (nForeign) {
    const fW = Float32Array.from(foreign)
    const fBroad = blur(fW, W, H, HL)
    const gBroad = blur(Float32Array.from({ length: N }, (_, i) => picL[i]! * fW[i]!), W, H, HL)
    const glare = new Float32Array(N)
    for (let i = 0; i < N; i++) {
      if (!foreign[i] || lw[i]! < 0.05 || fBroad[i]! < 0.05) continue
      glare[i] = Math.min(60, Math.max(0, gBroad[i]! / fBroad[i]! - picRoom[i]! / lw[i]! - 10))
    }
    const sheen = blur(glare, W, H, HL)
    for (let i = 0; i < N; i++) if (sheen[i]! > highlight[i]!) highlight[i] = sheen[i]!
  }

  ms.light = Date.now() - tStep; tStep = Date.now()
  /* ---- 5. paint */
  const out = Buffer.from(picture.data)
  const alpha = new Float32Array(N)
  let tiledCount = 0, painted = 0
  for (let i = 0; i < N; i++) {
    if (layers.surface[i]) tiledCount++
    if (!covered[i]) continue
    /* The hard rule, after all feathering: a protected pixel is never painted. */
    const a = isProtected(i) ? 0 : soft[i]! * (keep[i] ? 1 : soft[i]!)
    if (a <= 0.01) continue
    alpha[i] = a
    painted += a
    const h = highlight[i]!
    for (let c = 0; c < 3; c++) {
      const lit = knee(expected[i * 3 + c]! * shadeC[c]![i]!)
      /* Screen the reflection on: it brightens toward white but never past it, and never flattens the pattern. */
      const v = lit + h * (1 - lit / 255)
      out[i * 3 + c] = Math.max(0, Math.min(255, Math.round(v * a + picture.data[i * 3 + c]! * (1 - a))))
    }
  }
  ms.paint = Date.now() - tStep; tStep = Date.now()
  /* ---- 6. validate: measured leakage onto protected and solid objects (outlines as drawn, not dilated). */
  let protectedLeak = 0, solidLeak = 0, protectedPx = 0
  if (cls && opts.masks) {
    for (let i = 0; i < N; i++) {
      if (opts.masks[i] !== 3) continue
      if (cls[i] === 2 || glassEdge(i)) { protectedPx++; if (alpha[i]! > 0) { protectedLeak++; alpha[i] = 0; for (let c = 0; c < 3; c++) out[i * 3 + c] = picture.data[i * 3 + c]! } }
      else if (cls[i] === 1 && alpha[i]! > 0) { solidLeak++; alpha[i] = 0; for (let c = 0; c < 3; c++) out[i * 3 + c] = picture.data[i * 3 + c]! }
    }
  }
  const plan: PaintPlan = { width: W, height: H, alpha, covered, shade: shadeC as [Float32Array, Float32Array, Float32Array], highlight, homs: [...homs] }
  ms.validate = Date.now() - tStep
  return { data: out, coverage: tiledCount ? Math.min(1, painted / tiledCount) : 0, fit, applied: painted > 0, skipped, plan, validation: { protectedLeak, solidLeak, protectedPx, overruledPx: nForeign }, anchored: anchoredOn, ms, outlined, ...(partialNote ? { note: partialNote } : {}) }
}

function mul(a: Mat, b: Mat): Mat {
  const o = new Array(9).fill(0)
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k]! * b[k * 3 + c]!
  return o.map((v) => v / o[8])
}
