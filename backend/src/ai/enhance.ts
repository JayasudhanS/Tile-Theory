import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
import sharp from 'sharp'

/*
  SHARPER THAN THE MODEL DRAWS — every AI picture, enhanced on the way in.

  Real-ESRGAN (github.com/xinntao/Real-ESRGAN, BSD-3), through its portable
  realesrgan-ncnn-vulkan build: the realesrgan-x4plus photo model upscales
  4x on the GPU, then Lanczos brings it down to 2x — cleaner than a 2x model,
  and the same recipe the showroom's own panoramas were made with.

  The executable is found at REALESRGAN_BIN, or by default in
  backend/.data/tools/realesrgan/ (gitignored, like everything in .data).

  Without it — or if the GPU refuses — a picture is still enhanced, the plain
  way: 2x with Lanczos, an unsharp mask tuned for joint lines and veining, and
  a slight lift in contrast. `method` says which was used, and the app says
  so; an enhancement is never the reason a mockup is lost.

  A PANORAMA (`wrap`) is padded with its OWN opposite edges first, so the
  upscaler sees the 360° seam as the continuous surface it is and the join
  stays invisible.
*/

const run = promisify(execFile)
const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_BIN = join(HERE, '..', '..', '.data', 'tools', 'realesrgan',
  process.platform === 'win32' ? 'realesrgan-ncnn-vulkan.exe' : 'realesrgan-ncnn-vulkan')

export function enhancerPath(): string | null {
  const bin = process.env.REALESRGAN_BIN || DEFAULT_BIN
  return existsSync(bin) ? bin : null
}

export interface Enhanced {
  data: Buffer
  width: number
  height: number
  /** False only when the picture came back exactly as it went in. */
  enhanced: boolean
  /** 'realesrgan' — the AI upscaler; 'sharpen' — the plain fallback; 'fast' — the quick resize chosen on purpose. */
  method: 'realesrgan' | 'sharpen' | 'fast' | null
  note?: string
}

/*
  WHICH UPSCALER — ENHANCE_UPSCALER in backend/.env. Both are free and local.

    auto        (default) a mockup preview is resized the quick way, because a
                salesperson is waiting on it and most previews are thrown
                away; a 360° — made in the background, and looked at from
                inside — goes through Real-ESRGAN.
    realesrgan  everything through Real-ESRGAN (about half a minute more per
                mockup on a laptop GPU).
    fast        nothing through Real-ESRGAN.

  Either way the TILES are not left to an upscaler: their fine detail is put
  back from the tile's own photograph afterwards (ai/tileLock.ts). Real-ESRGAN
  only decides how crisp the furniture is.
*/
export function upscalerFor(job: 'mockup' | 'panorama'): 'realesrgan' | 'fast' {
  const named = (process.env.ENHANCE_UPSCALER ?? '').trim().toLowerCase()
  if (named === 'realesrgan' || named === 'fast') return named
  return job === 'panorama' ? 'realesrgan' : 'fast'
}

/*
  A SMALL STEP NEEDS NO AI UPSCALER. A native 2K picture reaches the 4K it is
  kept at by a 1.52× step: there is real detail at every pixel already, and
  Lanczos with a light unsharp mask keeps it — where Real-ESRGAN, run 4× and
  then shrunk, took 64 s on that picture against 20 s on a 1K one (Nov 2026 2K
  test). Below this factor a mockup is enlarged the quick way, whatever
  ENHANCE_UPSCALER says. ENHANCE_AI_MIN_SCALE in .env changes it (a 1K picture
  needs 3.04×, so it is not affected).
*/
export function aiUpscaleMinScale(): number {
  const v = Number(process.env.ENHANCE_AI_MIN_SCALE)
  return Number.isFinite(v) && v >= 1 ? v : 1.6
}

/* One upscale at a time: two 4x passes at once would fight over one GPU. */
let queue: Promise<unknown> = Promise.resolve()

/*
  `maxScale` — how far one picture may be enlarged. 2x by default; a mockup
  kept at 4K asks up to 4x, which is Real-ESRGAN's own native factor, so a 1K
  picture reaches 3840 px from the model's x4 pass with only a Lanczos step down.
*/
export function enhanceImage(input: Buffer, opts: { wrap?: boolean; maxLongSide?: number; maxScale?: number; fast?: boolean; crisp?: boolean } = {}): Promise<Enhanced> {
  /* The quick way uses no GPU, so it does not wait behind a panorama that is using it. */
  if (opts.fast) return enhanceFast(input, opts)
  const job = queue.then(() => enhanceNow(input, opts))
  queue = job.catch(() => undefined)
  return job
}

async function enhanceNow(input: Buffer, { wrap = false, maxLongSide = 7680, maxScale = 2 }: { wrap?: boolean; maxLongSide?: number; maxScale?: number }): Promise<Enhanced> {
  const meta = await sharp(input).metadata()
  const W = meta.width ?? 0
  const H = meta.height ?? 0
  const asIs = (note: string): Enhanced => ({ data: input, width: W, height: H, enhanced: false, method: null, note })
  if (!W || !H) return asIs('unreadable picture')

  /* 2x, but never past the largest picture anything here shows. */
  const scale = Math.min(Math.min(4, maxScale), maxLongSide / Math.max(W, H))
  if (scale <= 1.05) return asIs('already at full size')

  const bin = enhancerPath()
  if (!bin) return sharpenFallback(input, W, H, scale, wrap, 'Real-ESRGAN is not installed (backend/.data/tools/realesrgan)')

  const dir = join(tmpdir(), `tt-enhance-${randomBytes(6).toString('hex')}`)
  mkdirSync(dir, { recursive: true })
  const src = join(dir, 'in.png')
  const out = join(dir, 'x4.png')
  const P = wrap ? 64 : 0
  try {
    const flat = sharp(input).removeAlpha()
    if (wrap) {
      const raw = await flat.raw().toBuffer({ resolveWithObject: true })
      const asRaw = { raw: { width: raw.info.width, height: raw.info.height, channels: raw.info.channels } }
      const strip = (left: number) => sharp(raw.data, asRaw).extract({ left, top: 0, width: P, height: H }).png().toBuffer()
      await sharp({ create: { width: W + P * 2, height: H, channels: 3, background: '#000' } })
        .composite([
          { input: await strip(W - P), left: 0, top: 0 },
          { input: await sharp(raw.data, asRaw).png().toBuffer(), left: P, top: 0 },
          { input: await strip(0), left: W + P, top: 0 },
        ])
        .png().toFile(src)
    } else {
      await flat.png().toFile(src)
    }

    await run(bin, ['-i', src, '-o', out, '-n', 'realesrgan-x4plus', '-s', '4', '-f', 'png'],
      { cwd: dirname(bin), timeout: 10 * 60_000, windowsHide: true })
    if (!existsSync(out)) return sharpenFallback(input, W, H, scale, wrap, 'Real-ESRGAN produced no picture')

    const w = Math.round(W * scale)
    const h = Math.round(H * scale)
    let data: Buffer = await sharp(out, { limitInputPixels: false })
      .extract({ left: P * 4, top: 0, width: W * 4, height: H * 4 })
      .resize(w, h, { kernel: 'lanczos3' })
      .png({ compressionLevel: 3 })
      .toBuffer()
    /*
      Past 2x (a mockup taken to 4K), realesrgan-x4plus starts to paint: linen
      turns to brush strokes and a honed tile goes plastic. A quarter of a
      plain Lanczos enlargement mixed back in keeps the real grain under the
      sharp edges — the usual finishing step for an AI upscale.
    */
    if (scale > 2.05) data = await blendNatural(data, input, w, h, 0.25)
    return { data, width: w, height: h, enhanced: true, method: 'realesrgan' }
  } catch (err) {
    return sharpenFallback(input, W, H, scale, wrap, (err as Error).message.split('\n')[0] ?? 'Real-ESRGAN failed')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/*
  THE QUICK WAY: Lanczos to the size the picture is kept at, and a light
  unsharp mask. Under a second. `wrap` pads a panorama with its own opposite
  edges so the seam stays closed.
*/
async function enhanceFast(input: Buffer, { wrap = false, maxLongSide = 7680, maxScale = 2, crisp = false }: { wrap?: boolean; maxLongSide?: number; maxScale?: number; crisp?: boolean }): Promise<Enhanced> {
  const meta = await sharp(input).metadata()
  const W = meta.width ?? 0, H = meta.height ?? 0
  if (!W || !H) return { data: input, width: W, height: H, enhanced: false, method: null, note: 'unreadable picture' }
  const scale = Math.min(Math.min(4, maxScale), maxLongSide / Math.max(W, H))
  if (scale <= 1.05) return { data: input, width: W, height: H, enhanced: false, method: null, note: 'already at full size' }
  const w = Math.round(W * scale), h = Math.round(H * scale)
  const P = wrap ? 32 : 0
  let src = sharp(input).removeAlpha()
  if (wrap) src = sharp(await src.extend({ left: P, right: P, extendWith: 'repeat' }).png({ compressionLevel: 1 }).toBuffer())
  const data = await sharp(await src
    .resize(Math.round((W + P * 2) * scale), h, { kernel: 'lanczos3', fit: 'fill' })
    /*
      `crisp`: a native 2K picture's small step to 4K. A medium unsharp mask
      there matches Real-ESRGAN's edge sharpness on furniture and leaves
      (mean Laplacian, Nov 2026 2K test: chair 9.63 vs 9.64, plant 18.8 vs
      20.8) in half a second instead of 64, with no visible haloes.
    */
    .sharpen(crisp ? { sigma: 1.0, m1: 0.5, m2: 2.0, x1: 2, y2: 12, y3: 20 } : { sigma: 0.8, m1: 0.3, m2: 1.2, x1: 2, y2: 10, y3: 16 })
    .png({ compressionLevel: 1 }).toBuffer())
    .extract({ left: Math.round(P * scale), top: 0, width: w, height: h })
    .png({ compressionLevel: 1 }).toBuffer()
  return { data, width: w, height: h, enhanced: true, method: 'fast' }
}

/*
  THE PLAIN ENHANCEMENT, when Real-ESRGAN is not there: Lanczos to the same
  size the AI upscaler would make, then an unsharp mask small enough to crisp
  a 2 mm joint and a vein without haloes, and a touch of contrast. A panorama
  is padded with its own opposite edges first, like the AI path, so the
  sharpening cannot open the 360° seam.
*/
async function sharpenFallback(input: Buffer, W: number, H: number, scale: number, wrap: boolean, why: string): Promise<Enhanced> {
  const w = Math.round(W * scale)
  const h = Math.round(H * scale)
  const P = wrap ? 32 : 0
  let src = sharp(input).removeAlpha()
  if (wrap) src = sharp(await src.extend({ left: P, right: P, extendWith: 'repeat' }).png().toBuffer())
  const padded = Math.round((W + P * 2) * scale)
  const data = await sharp(await src
    .resize(padded, h, { kernel: 'lanczos3' })
    .sharpen({ sigma: 0.9, m1: 0.4, m2: 1.6, x1: 2, y2: 12, y3: 20 })
    .linear(1.04, -4)
    .png({ compressionLevel: 1 })
    .toBuffer())
    .extract({ left: Math.round(P * scale), top: 0, width: w, height: h })
    .png({ compressionLevel: 3 })
    .toBuffer()
  console.warn(`  enhance  : sharpened instead — ${why}`)
  return { data, width: w, height: h, enhanced: true, method: 'sharpen', note: why }
}

/* out = (1 − k) × upscaled + k × a Lanczos enlargement of the original. */
async function blendNatural(upscaled: Buffer, original: Buffer, w: number, h: number, k: number): Promise<Buffer> {
  const [u, l] = await Promise.all([
    sharp(upscaled).removeAlpha().raw().toBuffer(),
    sharp(original).removeAlpha().resize(w, h, { kernel: 'lanczos3', fit: 'fill' }).raw().toBuffer(),
  ])
  if (u.length !== l.length) return upscaled
  for (let i = 0; i < u.length; i++) u[i] = Math.round(u[i]! * (1 - k) + l[i]! * k)
  return sharp(u, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 3 }).toBuffer()
}
