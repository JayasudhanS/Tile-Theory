import sharp from 'sharp'
import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { ROOT } from '../config.js'
import { storage } from '../storage/index.js'

/*
  EACH MOCKUP'S PROCESSING HISTORY — kept, so a defect can be traced to the
  stage that made it rather than guessed at from the finished picture.

  Stored beside the mockup, under debug/<mockup key>/:

    raw.webp        the AI's own picture, before any tile was touched
    masks.png       what the vision model saw: floor blue, walls green, solid
                    objects red, PROTECTED objects (mirror, fittings) magenta,
                    TRANSPARENT ones (glass) cyan, sparse ones (plants) yellow
    tilemask.png    where the true tile was painted, and how strongly (white)
    input.jpg       reference image 1 as the model was sent it (the tile layout)
    masks-label.png the masks as numbers (0 nothing, 1 floor, 3 object, 10+ each
    masks-class.png wall) and object classes (1 solid … 4 glass), grey levels —
                    so a composite can be replayed offline without a new call
    composite.webp  the AI's picture with the true tiles, at the AI's size
    report.json     every stage's time, the cost estimate, tokens, coverage,
                    validation counts and why anything was skipped

  and one line per mockup in backend/.data/mockups.log, for benchmarks.

  Written AFTER the mockup is saved and never awaited by the request: keeping
  history must not cost the salesperson a second, and a failure to keep it is
  logged and ignored.
*/

export interface MockupHistory {
  key: string
  raw: Buffer
  /** Reference image 1 as sent to the model. */
  input?: Buffer
  composite?: Buffer
  masks?: { width: number; height: number; label: Uint8Array; classes?: Uint8Array }
  alpha?: { width: number; height: number; data: Float32Array }
  report: Record<string, unknown>
}

const COLOURS: Record<number, [number, number, number]> = {
  1: [220, 40, 40],    // solid
  2: [230, 0, 230],    // protected
  3: [240, 200, 0],    // sparse
  4: [0, 200, 230],    // transparent
}

export function maskView(m: NonNullable<MockupHistory['masks']>): Promise<Buffer> {
  const { width: W, height: H, label, classes } = m
  const out = Buffer.alloc(W * H * 3, 30)
  for (let i = 0; i < W * H; i++) {
    const l = label[i]!
    const c: [number, number, number] = l === 1 ? [40, 90, 220] : l >= 10 ? [40, 180, 80]
      : l === 3 ? COLOURS[classes?.[i] ?? 1] ?? COLOURS[1]! : [30, 30, 30]
    out[i * 3] = c[0]; out[i * 3 + 1] = c[1]; out[i * 3 + 2] = c[2]
  }
  return sharp(out, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
}

export function keepHistory(h: MockupHistory): void {
  void (async () => {
    const base = `debug/${h.key}`
    const jobs: Promise<unknown>[] = [
      sharp(h.raw).webp({ quality: 90 }).toBuffer().then((b) => storage.put(`${base}/raw.webp`, b, 'image/webp')),
      storage.put(`${base}/report.json`, Buffer.from(JSON.stringify(h.report, null, 2)), 'application/json'),
    ]
    if (h.composite) jobs.push(sharp(h.composite).webp({ quality: 90 }).toBuffer().then((b) => storage.put(`${base}/composite.webp`, b, 'image/webp')))
    if (h.input) jobs.push(storage.put(`${base}/input.jpg`, h.input, 'image/jpeg'))
    if (h.masks) {
      const m = h.masks
      jobs.push(maskView(m).then((b) => storage.put(`${base}/masks.png`, b, 'image/png')))
      const grey = (a: Uint8Array) => sharp(Buffer.from(a), { raw: { width: m.width, height: m.height, channels: 1 } }).png().toBuffer()
      jobs.push(grey(m.label).then((b) => storage.put(`${base}/masks-label.png`, b, 'image/png')))
      if (m.classes) jobs.push(grey(m.classes).then((b) => storage.put(`${base}/masks-class.png`, b, 'image/png')))
    }
    if (h.alpha) {
      const a = Buffer.from(Array.from(h.alpha.data, (v) => Math.round(Math.min(1, Math.max(0, v)) * 255)))
      jobs.push(sharp(a, { raw: { width: h.alpha.width, height: h.alpha.height, channels: 1 } }).png().toBuffer()
        .then((b) => storage.put(`${base}/tilemask.png`, b, 'image/png')))
    }
    await Promise.all(jobs)
    await mkdir(join(ROOT, '.data'), { recursive: true })
    await appendFile(join(ROOT, '.data', 'mockups.log'), JSON.stringify({ at: new Date().toISOString(), key: h.key, ...h.report }) + '\n')
  })().catch((err) => console.warn(`  history  : not kept — ${(err as Error).message.split('\n')[0]}`))
}
