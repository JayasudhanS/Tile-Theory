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
  /** 'realesrgan' — the AI upscaler; 'sharpen' — the plain fallback. */
  method: 'realesrgan' | 'sharpen' | null
  note?: string
}

/* One upscale at a time: two 4x passes at once would fight over one GPU. */
let queue: Promise<unknown> = Promise.resolve()

export function enhanceImage(input: Buffer, opts: { wrap?: boolean; maxLongSide?: number } = {}): Promise<Enhanced> {
  const job = queue.then(() => enhanceNow(input, opts))
  queue = job.catch(() => undefined)
  return job
}

async function enhanceNow(input: Buffer, { wrap = false, maxLongSide = 7680 }: { wrap?: boolean; maxLongSide?: number }): Promise<Enhanced> {
  const meta = await sharp(input).metadata()
  const W = meta.width ?? 0
  const H = meta.height ?? 0
  const asIs = (note: string): Enhanced => ({ data: input, width: W, height: H, enhanced: false, method: null, note })
  if (!W || !H) return asIs('unreadable picture')

  /* 2x, but never past the largest picture anything here shows. */
  const scale = Math.min(2, maxLongSide / Math.max(W, H))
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
    const data = await sharp(out, { limitInputPixels: false })
      .extract({ left: P * 4, top: 0, width: W * 4, height: H * 4 })
      .resize(w, h, { kernel: 'lanczos3' })
      .png({ compressionLevel: 3 })
      .toBuffer()
    return { data, width: w, height: h, enhanced: true, method: 'realesrgan' }
  } catch (err) {
    return sharpenFallback(input, W, H, scale, wrap, (err as Error).message.split('\n')[0] ?? 'Real-ESRGAN failed')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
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
