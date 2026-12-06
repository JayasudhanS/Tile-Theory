import sharp from 'sharp'

/*
  THE TILE PHOTOGRAPH, CLEANED BEFORE ANY OF IT IS USED.

  Every reference the model sees — the layout, the swatch, the close-up — is
  built from the tile's own photograph. Whatever is wrong with that photograph
  is copied into every picture, and the model then "fixes" it in its own way.
  Three faults are common in showroom photography and all three are removed
  here, without touching the tile's colour:

    a border       a product shot on white (or a dark mat) has a flat margin
                   around the tile. Laid as a texture, that margin becomes a
                   thick false grout line every tile. Trimmed — but only when
                   all four edges really are flat, so a seamless texture whose
                   edge happens to be pale grout is never cropped.

    uneven light   a phone photo of a tile is brighter at one side or the
                   centre. Repeated across a floor, that gradient shows as a
                   checkerboard of light and dark tiles. A smooth surface
                   (a quadratic) is fitted to the brightness and divided out —
                   smooth enough that a printed pattern, a checker or veining
                   is left exactly as it is.

    alpha          flattened onto white, so no reference is sent with a
                   transparent hole the model fills with whatever it likes.

  The result is cached by the photograph's storage key: one tile is refined
  once, not once per mockup.

  And every reference is SENT as a 4:4:4 JPEG (toReferenceJpeg): a fraction of
  a PNG's bytes — about 8 MB less to upload per mockup — with full colour
  resolution, so a 1-pixel grout line keeps its colour.
*/

const CACHE = new Map<string, { at: number; image: Buffer }>()
const TTL_MS = 30 * 60_000
const MAX_ENTRIES = 48

export async function refinedFace(cacheKey: string, source: Buffer): Promise<Buffer> {
  const hit = CACHE.get(cacheKey)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.image
  let image: Buffer
  try {
    image = await refineFace(source)
  } catch (err) {
    console.warn(`  refine   : kept as supplied — ${(err as Error).message.split('\n')[0]}`)
    image = source
  }
  CACHE.set(cacheKey, { at: Date.now(), image })
  if (CACHE.size > MAX_ENTRIES) CACHE.delete(CACHE.keys().next().value!)
  return image
}

export async function refineFace(source: Buffer): Promise<Buffer> {
  /* Upright, opaque on white, 8-bit sRGB. */
  let img = sharp(source).rotate().flatten({ background: '#ffffff' }).toColourspace('srgb')
  let { data, info } = await img.raw().toBuffer({ resolveWithObject: true })
  let W = info.width, H = info.height
  const C = info.channels

  /* 1. A flat border all round → trim it. */
  const border = flatBorder(data, W, H, C)
  if (border) {
    const { left, top, width, height } = border
    ;({ data, info } = await sharp(data, { raw: { width: W, height: H, channels: C } })
      .extract({ left, top, width, height }).raw().toBuffer({ resolveWithObject: true }))
    W = info.width; H = info.height
  }

  /* 2. Uneven light → divide out a smooth fitted field. */
  flattenLight(data, W, H, C)

  return sharp(data, { raw: { width: W, height: H, channels: C } }).png({ compressionLevel: 1 }).toBuffer()
}

/*
  The four edge strips are each almost one flat colour, and the same colour —
  a background, not a tile. Returns the box inside it, or null.
*/
function flatBorder(d: Buffer, W: number, H: number, C: number): { left: number; top: number; width: number; height: number } | null {
  if (W < 64 || H < 64) return null
  const strip = Math.max(2, Math.round(Math.min(W, H) * 0.015))
  const stats = (x0: number, y0: number, x1: number, y1: number) => {
    let n = 0, s = 0, s2 = 0
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
      const i = (y * W + x) * C
      const l = 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!
      s += l; s2 += l * l; n++
    }
    const m = s / n
    return { m, sd: Math.sqrt(Math.max(0, s2 / n - m * m)) }
  }
  const edges = [stats(0, 0, W, strip), stats(0, H - strip, W, H), stats(0, 0, strip, H), stats(W - strip, 0, W, H)]
  const mean = edges.reduce((a, e) => a + e.m, 0) / 4
  if (edges.some((e) => e.sd > 4 || Math.abs(e.m - mean) > 6)) return null

  /* Walk in from each side while a whole row / column stays that background. */
  const isBg = (i: number) => Math.abs(0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]! - mean) < 14
  const rowBg = (y: number) => { let bad = 0; for (let x = 0; x < W; x += 3) if (!isBg((y * W + x) * C)) bad++; return bad < W / 3 * 0.02 }
  const colBg = (x: number) => { let bad = 0; for (let y = 0; y < H; y += 3) if (!isBg((y * W + x) * C)) bad++; return bad < H / 3 * 0.02 }
  let top = 0, bottom = H - 1, left = 0, right = W - 1
  while (top < H / 3 && rowBg(top)) top++
  while (bottom > (2 * H) / 3 && rowBg(bottom)) bottom--
  while (left < W / 3 && colBg(left)) left++
  while (right > (2 * W) / 3 && colBg(right)) right--
  /* A little inside the edge, so no halo of background survives. */
  const pad = 2
  top = Math.min(H - 1, top + pad); left = Math.min(W - 1, left + pad)
  bottom = Math.max(top + 1, bottom - pad); right = Math.max(left + 1, right - pad)
  const width = right - left + 1, height = bottom - top + 1
  /* Nothing found, or so much that it is the tile and not a margin. */
  if (width >= W - 4 && height >= H - 4) return null
  if (width < W * 0.5 || height < H * 0.5) return null
  return { left, top, width, height }
}

/*
  Least-squares fit of brightness to a + bx + cy + dx² + ey² + fxy over a
  coarse sample, then every pixel scaled by mean / fit. Skipped when the light
  is already even (under 4 % across the face), and the gain is held to ±15 %
  so a genuinely darker corner of a design is never "corrected" away.
*/
function flattenLight(d: Buffer, W: number, H: number, C: number) {
  const step = Math.max(1, Math.floor(Math.min(W, H) / 96))
  const A = Array.from({ length: 6 }, () => new Float64Array(6))
  const b = new Float64Array(6)
  const row = new Float64Array(6)
  let sum = 0, n = 0
  for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
    const i = (y * W + x) * C
    const l = 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!
    const u = x / W - 0.5, v = y / H - 0.5
    row[0] = 1; row[1] = u; row[2] = v; row[3] = u * u; row[4] = v * v; row[5] = u * v
    for (let p = 0; p < 6; p++) { b[p] = b[p]! + row[p]! * l; const Ap = A[p]!; for (let q = 0; q < 6; q++) Ap[q] = Ap[q]! + row[p]! * row[q]! }
    sum += l; n++
  }
  const coef = solve(A, b)
  if (!coef) return
  const mean = sum / n
  if (mean < 8) return
  const field = (u: number, v: number) => coef[0]! + coef[1]! * u + coef[2]! * v + coef[3]! * u * u + coef[4]! * v * v + coef[5]! * u * v
  let lo = Infinity, hi = -Infinity
  for (const u of [-0.5, 0, 0.5]) for (const v of [-0.5, 0, 0.5]) { const f = field(u, v); lo = Math.min(lo, f); hi = Math.max(hi, f) }
  if (lo <= 0 || (hi - lo) / mean < 0.04) return
  /*
    Only when the smooth field really IS the light: it must explain a fair
    share of the brightness variation (R²). A checker, a print or bold veining
    varies far more than any smooth surface can follow, so its R² is tiny and
    it is left exactly as photographed — a pattern is never "evened out".
  */
  let ssRes = 0, ssTot = 0
  for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
    const i = (y * W + x) * C
    const l = 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!
    const f = field(x / W - 0.5, y / H - 0.5)
    ssRes += (l - f) ** 2; ssTot += (l - mean) ** 2
  }
  if (ssTot <= 0 || 1 - ssRes / ssTot < 0.3) return
  for (let y = 0; y < H; y++) {
    const v = y / H - 0.5
    for (let x = 0; x < W; x++) {
      const g = Math.min(1.15, Math.max(0.87, mean / field(x / W - 0.5, v)))
      const i = (y * W + x) * C
      d[i] = Math.min(255, d[i]! * g); d[i + 1] = Math.min(255, d[i + 1]! * g); d[i + 2] = Math.min(255, d[i + 2]! * g)
    }
  }
}

/* Gaussian elimination with partial pivoting; null if singular. */
function solve(A: Float64Array[], b: Float64Array): number[] | null {
  const n = b.length
  const M = A.map((r, i) => [...r, b[i]!])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r
    if (Math.abs(M[p]![c]!) < 1e-9) return null
    ;[M[c], M[p]] = [M[p]!, M[c]!]
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = M[r]![c]! / M[c]![c]!
      { const Mr = M[r]!, Mc = M[c]!; for (let k = c; k <= n; k++) Mr[k] = Mr[k]! - f * Mc[k]! }
    }
  }
  return M.map((r, i) => r[n]! / r[i]!)
}

/*
  How a reference travels: JPEG at quality 90 with no chroma subsampling, so
  thin coloured joints keep their colour. A long side over `maxSide` is brought
  down with Lanczos and a light sharpen — what a reference is FOR is edges.
*/
export async function toReferenceJpeg(image: Buffer, maxSide = 1536): Promise<Buffer> {
  const meta = await sharp(image).metadata()
  const long = Math.max(meta.width ?? 0, meta.height ?? 0)
  let s = sharp(image).removeAlpha()
  if (long > maxSide) s = s.resize(maxSide, maxSide, { fit: 'inside', kernel: 'lanczos3' }).sharpen({ sigma: 0.5 })
  return s.jpeg({ quality: 90, chromaSubsampling: '4:4:4' }).toBuffer()
}
