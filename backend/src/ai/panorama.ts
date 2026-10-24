import sharp from 'sharp'

/*
  FINISHING A 360° PANORAMA — what a prompt does not guarantee.

  Asking for an "equirectangular panorama" gets a 2:1 picture drawn in that
  projection, usually convincingly — but nothing promises that its left and
  right edges meet, or that the top and bottom rows pinch cleanly to a point.
  So every panorama is FINISHED and MEASURED before it is used:

    · the wrap seam is blended — the colour step between the two edges is
      shared out across a narrow band either side, so they meet;
    · the poles are eased to the average of their rows, so looking straight
      up or down shows a quiet ceiling and floor rather than a swirl;
    · the seam is scored before and after against the picture's own
      column-to-column change (1.0 = an ordinary column step).

  Shared by scripts/generate-showroom.ts (the built-in showroom) and
  showroom/studioRooms.ts (rooms made from a board in the app).
*/

export type Raw = { data: Buffer; width: number; height: number; channels: number }

/** Mean colour step across the wrap seam, relative to an ordinary column step. */
export function seamScore({ data, width: W, height: H, channels: C }: Raw): number {
  let seam = 0
  let normal = 0
  let n = 0
  for (let y = 0; y < H; y++) {
    const row = y * W * C
    for (let c = 0; c < 3; c++) {
      seam += Math.abs(data[row + c]! - data[row + (W - 1) * C + c]!)
      /* An ordinary neighbouring pair, sampled across the width. */
      const x = 1 + ((y * 7919) % (W - 2))
      normal += Math.abs(data[row + x * C + c]! - data[row + (x + 1) * C + c]!)
      n++
    }
  }
  return (seam / n) / Math.max(0.5, normal / n)
}

/*
  The seam, closed. The colour difference between the first and last column
  is measured per row (smoothed down the image, so one noisy row does not
  streak), and half of it is added on one side and taken off the other,
  fading out across a band — so at the seam itself both edges reach the same
  colour, and a few percent of the width away nothing has changed.
*/
export function closeSeam(raw: Raw) {
  const { data, width: W, height: H, channels: C } = raw
  const band = Math.round(W * 0.035)
  const diff = new Float32Array(H * 3)
  for (let y = 0; y < H; y++) {
    for (let c = 0; c < 3; c++) diff[y * 3 + c] = data[y * W * C + c]! - data[y * W * C + (W - 1) * C + c]!
  }
  const R = 6
  const smooth = new Float32Array(H * 3)
  for (let y = 0; y < H; y++) {
    for (let c = 0; c < 3; c++) {
      let s = 0
      let k = 0
      for (let d = -R; d <= R; d++) {
        const yy = Math.min(H - 1, Math.max(0, y + d))
        s += diff[yy * 3 + c]!
        k++
      }
      smooth[y * 3 + c] = s / k
    }
  }
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)))
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < band; x++) {
      const w = (1 - x / band) ** 2
      const xr = W - 1 - x
      for (let c = 0; c < 3; c++) {
        const half = smooth[y * 3 + c]! / 2
        const l = y * W * C + x * C + c
        const r = y * W * C + xr * C + c
        data[l] = clamp(data[l]! - half * w)
        data[r] = clamp(data[r]! + half * w)
      }
    }
  }
}

/*
  The poles, eased. Every pixel of the top row is the same point straight up,
  so any detail there becomes a pinwheel in the viewer. The top and bottom few
  percent fade towards the average colour of the rows they start from.
*/
export function easePoles(raw: Raw) {
  const { data, width: W, height: H, channels: C } = raw
  const p = Math.round(H * 0.07)
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)))
  for (const top of [true, false]) {
    const mean = [0, 0, 0]
    const rows = Math.max(1, Math.round(p / 3))
    for (let k = 0; k < rows; k++) {
      const y = top ? k : H - 1 - k
      for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) mean[c]! += data[y * W * C + x * C + c]!
    }
    for (let c = 0; c < 3; c++) mean[c] = mean[c]! / (rows * W)
    for (let k = 0; k < p; k++) {
      const y = top ? k : H - 1 - k
      const t = ((p - k) / p) ** 2
      for (let x = 0; x < W; x++) {
        for (let c = 0; c < 3; c++) {
          const i = y * W * C + x * C + c
          data[i] = clamp(data[i]! + (mean[c]! - data[i]!) * t)
        }
      }
    }
  }
}

/*
  A real perspective view out of a panorama — reprojected, not cropped, so its
  walls are straight the way a photograph's are.
*/
export function perspective(raw: Raw, yawFraction: number, hfovDeg: number, pitchDeg = -4, w = 1200, h = 800): Buffer {
  const { data, width: W, height: H, channels: C } = raw
  const hfov = (hfovDeg * Math.PI) / 180
  const tx = Math.tan(hfov / 2)
  const ty = tx * (h / w)
  const pitch = (pitchDeg * Math.PI) / 180
  const pixels = Buffer.alloc(w * h * 3)
  const centre = yawFraction * 2 * Math.PI
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = ((2 * (i + 0.5)) / w - 1) * tx
      const y = (1 - (2 * (j + 0.5)) / h) * ty
      /* Pitch about the camera's own sideways axis, then out along the yaw. */
      const z1 = Math.cos(pitch) - y * Math.sin(pitch)
      const y1 = Math.sin(pitch) + y * Math.cos(pitch)
      const lon = centre + Math.atan2(x, z1)
      const lat = Math.atan2(y1, Math.hypot(x, z1))
      let u = (lon / (2 * Math.PI)) * W
      u = ((u % W) + W) % W
      const v = Math.min(H - 1.001, Math.max(0, (0.5 - lat / Math.PI) * H))
      const x0 = Math.floor(u)
      const y0 = Math.floor(v)
      const fx = u - x0
      const fy = v - y0
      const x1 = (x0 + 1) % W
      const y1i = Math.min(H - 1, y0 + 1)
      for (let c = 0; c < 3; c++) {
        const a = data[y0 * W * C + x0 * C + c]!
        const b = data[y0 * W * C + x1 * C + c]!
        const d = data[y1i * W * C + x0 * C + c]!
        const e = data[y1i * W * C + x1 * C + c]!
        pixels[(j * w + i) * 3 + c] = Math.round((a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy)
      }
    }
  }
  return pixels
}

/*
  A model picture made into a usable panorama: exactly 2:1 (sizes come in
  16-pixel steps, so the largest is 3824x1904 — a hair over; a fraction of a
  percent of height is the cheapest place to make that true), seam closed and
  poles eased. Returns the raw pixels and how good the seam is.
*/
export async function finishPanorama(original: Buffer): Promise<{ raw: Raw; ratio: number; seamBefore: number; seamAfter: number }> {
  const meta = await sharp(original).metadata()
  const W = meta.width!
  const { data, info } = await sharp(original).removeAlpha().resize(W, Math.round(W / 2), { fit: 'fill' })
    .raw().toBuffer({ resolveWithObject: true })
  const raw: Raw = { data, width: info.width, height: info.height, channels: info.channels }
  const ratio = raw.width / raw.height
  const seamBefore = seamScore(raw)
  closeSeam(raw)
  easePoles(raw)
  return { raw, ratio, seamBefore, seamAfter: seamScore(raw) }
}

/* Raw pixels back to an encoded picture. */
export const encodeRaw = (raw: Raw) =>
  sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: raw.channels as 3 } })

/* ------------------------------------------------------------ seam repair */

/*
  THE WRAP SEAM, REPAIRED BY THE MODEL.

  closeSeam() above shares out a colour step; it cannot fix a CAR cut in two,
  or a sofa that ends at the left edge and starts again at the right — a model
  draws a 2:1 picture as a flat image and has no idea its two ends touch. So
  the picture is rolled by half its width (the seam is now the middle of the
  frame, with the whole room's content either side of it), the strip around it
  is masked, and the model is asked to redraw just that strip so the room runs
  on across it. Rolled back, the seam is whole.
*/

/** The picture with its left and right halves swapped. */
export async function rollHalf(image: Buffer): Promise<Buffer> {
  const meta = await sharp(image).metadata()
  const W = meta.width!
  const H = meta.height!
  const half = Math.floor(W / 2)
  const left = await sharp(image).extract({ left: 0, top: 0, width: half, height: H }).png().toBuffer()
  const right = await sharp(image).extract({ left: half, top: 0, width: W - half, height: H }).png().toBuffer()
  return sharp({ create: { width: W, height: H, channels: 3, background: '#000' } })
    .composite([{ input: right, left: 0, top: 0 }, { input: left, left: W - half, top: 0 }])
    .png().toBuffer()
}

/** A mask that is open (transparent) only in the vertical strip at the middle. */
export async function seamMask(width: number, height: number, share = 0.18): Promise<Buffer> {
  const strip = Math.round(width * share)
  const x0 = Math.round((width - strip) / 2)
  /* Opaque everywhere (keep), then the strip punched out (redraw). */
  const keep = await sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } }).png().toBuffer()
  const hole = await sharp({ create: { width: strip, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()
  return sharp(keep).composite([{ input: hole, left: x0, top: 0, blend: 'dest-out' }]).png().toBuffer()
}

export const SEAM_REPAIR_PROMPT = [
  'This is a 360-degree equirectangular panorama of a room, 2:1. The vertical band that is open in the mask is',
  'where the picture used to wrap round from its right edge to its left edge, and the room does not yet run on',
  'properly across it.',
  'Redraw ONLY that band so the room is continuous through it: anything the band cuts — a car, a sofa, a bed, a',
  'door, a window, a cabinet — must be one whole, natural object or must be replaced by plain wall; tile joints and',
  'courses must carry straight on at exactly the same size and spacing; keep the same walls, floor, ceiling,',
  'lighting and style, at a realistic human scale (nothing huge, nothing close to the camera).',
  'Change nothing outside the band. No text, no people.',
].join(' ')
