import sharp from 'sharp'
import { perspective, seamScore, type Raw } from './panorama.js'

/*
  STAGE 5 — IS THIS A GOOD 360° OF THAT ROOM? Measured, not assumed.

  Every panorama is checked before it reaches the showroom, against itself
  and against the approved picture it was made from. Each check is a number;
  a few are HARD — a picture that fails one is rejected and the job tries
  again (or fails, saying why) — the rest are reported so runs can be
  compared over time.

    projection    exactly 2:1 and wide enough to look around in        HARD
    blank         black or empty regions                                HARD
    duplicate     the two halves the same picture, or one the mirror    HARD
                  of the other (the source pasted round the sphere)
    seam          the step where the left and right edges meet, before  HARD past a
                  any finishing, relative to an ordinary column step    hard limit
    consistency   the straight-ahead view, reprojected from the 360°,   HARD when far
                  against the approved picture: colours and structure   off
    tiles         the floor all round the camera against the floor tile soft
    poles         how quiet the zenith and nadir are                    soft

  The thresholds were set by measuring the showroom's own accepted rooms
  (npm run eval:360 -- --existing; docs/eval/). On the eight rooms of
  31 Oct 2026: consistency 0.56–0.72, halves/mirror correlation up to 0.79 (a
  symmetric living room with a sofa at each end — not a copy), blank at most
  0.008, floor-vs-tile ΔE 2.5–29.7. A true copy or mirror correlates above
  0.95. They are constants here so a change is a reviewed change.
*/

export const VALIDATION_VERSION = 'pano-validate-1'

export const LIMITS = {
  minWidth: 2048,
  ratioTolerance: 0.01,
  /** Share of the picture that may be pure black or flat. */
  maxBlank: 0.01,
  /** Correlation above which two halves count as the same picture. */
  maxHalfCorrelation: 0.92,
  /** seamScore of the raw model output; an ordinary column step is 1. Not yet calibrated on logged runs, so set loose: only a gross break rejects; above 8 warns. */
  maxSeamRaw: 25,
  /** Front-view similarity to the approved picture, 0–1. */
  minConsistency: 0.4,
  /** Mean colour difference (CIE76 ΔE) of the floor round the camera against its tile; lighting moves it, so it only warns. */
  maxTileDeltaE: 30,
}

export interface Validation {
  version: string
  ok: boolean
  /** Hard failures, as failure categories. */
  failures: string[]
  warnings: string[]
  /** 0–100, for comparing runs. */
  score: number
  metrics: {
    width: number
    height: number
    ratio: number
    blank: number
    halfCorrelation: number
    mirrorCorrelation: number
    seamRaw: number | null
    seamAfter: number
    consistency: number | null
    colourSimilarity: number | null
    structureSimilarity: number | null
    tileDeltaE: number | null
    poleNoise: number
  }
}

/* ------------------------------------------------------------ helpers */

function toLab(r: number, g: number, b: number): [number, number, number] {
  const lin = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
  const R = lin(r), G = lin(g), B = lin(b)
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))]
}
const deltaE = (a: [number, number, number], b: [number, number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

function meanRgb(data: Buffer, channels: number, from = 0, to = data.length): [number, number, number] {
  let r = 0, g = 0, b = 0, n = 0
  for (let i = from; i < to; i += channels) { r += data[i]!; g += data[i + 1]!; b += data[i + 2]!; n++ }
  return n ? [r / n, g / n, b / n] : [0, 0, 0]
}

function correlate(a: Float32Array, b: Float32Array): number {
  let ma = 0, mb = 0
  for (let i = 0; i < a.length; i++) { ma += a[i]!; mb += b[i]! }
  ma /= a.length; mb /= b.length
  let s = 0, sa = 0, sb = 0
  for (let i = 0; i < a.length; i++) { const x = a[i]! - ma, y = b[i]! - mb; s += x * y; sa += x * x; sb += y * y }
  return s / Math.sqrt(Math.max(1e-9, sa * sb))
}

async function grey(input: Buffer | { data: Buffer; width: number; height: number; channels: number }, w: number, h: number): Promise<Float32Array> {
  const img = Buffer.isBuffer(input)
    ? sharp(input)
    : sharp(input.data, { raw: { width: input.width, height: input.height, channels: input.channels as 3 } })
  const { data } = await img.removeAlpha().greyscale().resize(w, h, { fit: 'fill' }).blur(0.8).raw().toBuffer({ resolveWithObject: true })
  return Float32Array.from(data)
}

/* 8×8×8 colour histogram; Bhattacharyya coefficient, 1 = identical distributions. */
async function histogram(input: Buffer): Promise<Float32Array> {
  const { data } = await sharp(input).removeAlpha().resize(96, 64, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true })
  const h = new Float32Array(512)
  for (let i = 0; i < data.length; i += 3) h[(data[i]! >> 5) * 64 + (data[i + 1]! >> 5) * 8 + (data[i + 2]! >> 5)]! += 1
  const n = data.length / 3
  for (let i = 0; i < 512; i++) h[i] = h[i]! / n
  return h
}
const bhattacharyya = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.sqrt(a[i]! * b[i]!); return s }

/* ------------------------------------------------------------ the checks */

export async function validatePanorama(opts: {
  /** The finished panorama's pixels (after seam closing and pole easing). */
  raw: Raw
  /*
    How much the enhancement step that follows will enlarge it (2 for the
    usual 2x). "Wide enough to look around in" is about the picture that is
    kept, so a 1K Nano Banana panorama — 1376 px, kept at 2752 — passes, while
    the 2:1 shape is still checked on the pixels as drawn.
  */
  upscale?: number
  /** seamScore of the model's own picture, before any finishing. */
  seamRaw?: number | null
  /** The approved picture the 360° was made from. */
  original?: Buffer | null
  /** Horizontal field of view of the approved picture, if the analysis estimated it. */
  fovDeg?: number
  /** The floor tile's face, for the tile check. */
  floorFace?: Buffer | null
}): Promise<Validation> {
  const { raw } = opts
  const W = raw.width, H = raw.height, C = raw.channels
  const failures: string[] = []
  const warnings: string[] = []

  /* projection */
  const ratio = W / H
  if (Math.abs(ratio - 2) > LIMITS.ratioTolerance * 2) failures.push('projection')
  if (W * Math.max(1, opts.upscale ?? 1) < LIMITS.minWidth) failures.push('projection')

  /* blank: pure black, or 16×16 blocks with no variation at all */
  const small = await sharp(raw.data, { raw: { width: W, height: H, channels: C as 3 } })
    .resize(512, 256, { fit: 'fill' }).raw().toBuffer()
  let blankPx = 0
  for (let i = 0; i < small.length; i += 3) if (small[i]! + small[i + 1]! + small[i + 2]! < 18) blankPx++
  let flatBlocks = 0, blocks = 0
  for (let by = 16; by < 240; by += 16) for (let bx = 0; bx < 512; bx += 16) {
    let mn = 255, mx = 0
    for (let y = by; y < by + 16; y++) for (let x = bx; x < bx + 16; x++) {
      const v = small[(y * 512 + x) * 3 + 1]!
      if (v < mn) mn = v
      if (v > mx) mx = v
    }
    blocks++
    if (mx - mn <= 1) flatBlocks++
  }
  const blank = Math.max(blankPx / (small.length / 3), flatBlocks / blocks)
  if (blank > LIMITS.maxBlank) failures.push('blank')

  /* duplicate: left half against right half, and against its mirror */
  const g = await grey(raw, 256, 128)
  const left = new Float32Array(128 * 128), right = new Float32Array(128 * 128), mirror = new Float32Array(128 * 128)
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    left[y * 128 + x] = g[y * 256 + x]!
    right[y * 128 + x] = g[y * 256 + 128 + x]!
    mirror[y * 128 + x] = g[y * 256 + 255 - x]!
  }
  /* The floor and ceiling bands are alike in any room; compare the walls. */
  const band = (a: Float32Array) => a.slice(32 * 128, 96 * 128)
  const halfCorrelation = correlate(band(left), band(right))
  const mirrorCorrelation = correlate(band(left), band(mirror))
  if (Math.max(halfCorrelation, mirrorCorrelation) > LIMITS.maxHalfCorrelation) failures.push('duplicate')

  /* seam */
  const seamAfter = seamScore(raw)
  const seamRaw = opts.seamRaw ?? null
  if (seamRaw !== null && seamRaw > LIMITS.maxSeamRaw) failures.push('seam')
  else if (seamRaw !== null && seamRaw > 8) warnings.push('seam')

  /* poles: variation left in the top and bottom rows */
  const rowNoise = (y: number) => {
    let mn = 255, mx = 0
    for (let x = 0; x < 512; x++) { const v = small[(y * 512 + x) * 3 + 1]!; if (v < mn) mn = v; if (v > mx) mx = v }
    return mx - mn
  }
  const poleNoise = Math.max(rowNoise(0), rowNoise(255))
  if (poleNoise > 40) warnings.push('poles')

  /* consistency with the approved picture */
  let consistency: number | null = null, colourSimilarity: number | null = null, structureSimilarity: number | null = null
  if (opts.original) {
    const meta = await sharp(opts.original).metadata()
    const ow = 480
    const oh = Math.max(160, Math.round(ow * ((meta.height ?? 2) / (meta.width ?? 3))))
    const front = perspective(raw, 0.5, opts.fovDeg ?? 76, 0, ow, oh)
    const frontPng = await sharp(front, { raw: { width: ow, height: oh, channels: 3 } }).png().toBuffer()
    colourSimilarity = bhattacharyya(await histogram(frontPng), await histogram(opts.original))
    structureSimilarity = Math.max(0, correlate(await grey(frontPng, 96, 64), await grey(opts.original, 96, 64)))
    consistency = 0.6 * colourSimilarity + 0.4 * structureSimilarity
    if (consistency < LIMITS.minConsistency) failures.push('consistency')
    else if (consistency < LIMITS.minConsistency + 0.15) warnings.push('consistency')
  }

  /* tiles: the floor band all round the camera (well below the horizon) against the floor tile */
  let tileDeltaE: number | null = null
  if (opts.floorFace) {
    const floorStart = Math.floor(256 * 0.78) * 512 * 3
    const floorEnd = Math.floor(256 * 0.92) * 512 * 3
    const floor = meanRgb(small, 3, floorStart, floorEnd)
    const { data: tile } = await sharp(opts.floorFace).removeAlpha().resize(64, 64, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true })
    tileDeltaE = deltaE(toLab(...floor), toLab(...meanRgb(tile, 3)))
    if (tileDeltaE > LIMITS.maxTileDeltaE) warnings.push('tiles')
  }

  const unique = [...new Set(failures)]
  const parts = [
    1 - Math.min(1, blank / LIMITS.maxBlank),
    1 - Math.min(1, Math.max(0, Math.max(halfCorrelation, mirrorCorrelation)) / LIMITS.maxHalfCorrelation) * 0.5,
    seamRaw === null ? 1 : 1 - Math.min(1, seamRaw / LIMITS.maxSeamRaw),
    consistency ?? 0.7,
    tileDeltaE === null ? 0.7 : 1 - Math.min(1, tileDeltaE / (LIMITS.maxTileDeltaE * 2)),
  ]
  const score = Math.round((parts.reduce((s, p) => s + p, 0) / parts.length) * 100)

  return {
    version: VALIDATION_VERSION,
    ok: unique.length === 0,
    failures: unique,
    warnings,
    score,
    metrics: {
      width: W, height: H, ratio: Number(ratio.toFixed(4)),
      blank: Number(blank.toFixed(4)),
      halfCorrelation: Number(halfCorrelation.toFixed(3)),
      mirrorCorrelation: Number(mirrorCorrelation.toFixed(3)),
      seamRaw: seamRaw === null ? null : Number(seamRaw.toFixed(2)),
      seamAfter: Number(seamAfter.toFixed(2)),
      consistency: consistency === null ? null : Number(consistency.toFixed(3)),
      colourSimilarity: colourSimilarity === null ? null : Number(colourSimilarity.toFixed(3)),
      structureSimilarity: structureSimilarity === null ? null : Number(structureSimilarity.toFixed(3)),
      tileDeltaE: tileDeltaE === null ? null : Number(tileDeltaE.toFixed(1)),
      poleNoise,
    },
  }
}
