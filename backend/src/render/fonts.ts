import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
  THE TYPEFACE FOR THINGS WE DRAW OURSELVES — the board image, and the PDF.

  The reference documents are set in Montserrat. It is not bundled (a font is a
  licensed file, and this repository should not guess), so this module looks for
  it and says plainly which face it ended up with:

    1. backend/assets/fonts/Montserrat-Medium.ttf  and  Montserrat-Bold.ttf
       (or the .otf / Fontsource .woff equivalents) — the brand face.
    2. A common system sans, so a board is still drawn in a clean, deterministic
       type rather than whatever the renderer's default happens to be.
    3. Nothing — callers fall back to a generic <text> element or to the PDF's
       built-in Helvetica. A board must never fail to draw over a typeface.

  TEXT IS TURNED INTO OUTLINES, not left as <text>. sharp rasterises SVG through
  librsvg, which only knows the fonts installed on the machine it runs on: the
  same board came out in different type on a laptop and on a server. Outlines
  make the picture a function of the font FILE alone.
*/

const require = createRequire(import.meta.url)
// fontkit ships no types and pdfkit already depends on it, so it is always here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fontkit: any = require('fontkit')

const HERE = dirname(fileURLToPath(import.meta.url))
export const FONT_DIR = join(HERE, '..', '..', 'assets', 'fonts')

export type Weight = 'regular' | 'bold'

const BRAND: Record<Weight, string[]> = {
  regular: [
    'Montserrat-Medium.ttf', 'Montserrat-Medium.otf', 'Montserrat-Regular.ttf',
    'montserrat-latin-500-normal.woff', 'montserrat-latin-400-normal.woff',
  ],
  bold: [
    'Montserrat-ExtraBold.ttf', 'Montserrat-Bold.ttf', 'Montserrat-Bold.otf',
    'montserrat-latin-800-normal.woff', 'montserrat-latin-700-normal.woff',
  ],
}

const SYSTEM: Record<Weight, string[]> = {
  regular: [
    'C:/Windows/Fonts/segoeui.ttf', 'C:/Windows/Fonts/arial.ttf',
    '/System/Library/Fonts/Supplemental/Arial.ttf', '/Library/Fonts/Arial.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
    '/usr/share/fonts/liberation/LiberationSans-Regular.ttf',
  ],
  bold: [
    'C:/Windows/Fonts/segoeuib.ttf', 'C:/Windows/Fonts/arialbd.ttf',
    '/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/Library/Fonts/Arial Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    '/usr/share/fonts/liberation/LiberationSans-Bold.ttf',
  ],
}

export interface Face {
  path: string
  family: string
  /** True only for the reference's own Montserrat. */
  brand: boolean
  /** Width of one line of text, in the units of `size`. */
  measure(text: string, size: number, tracking?: number): number
  /**
   * The text as SVG path data, baseline at (x, y), y growing downward.
   * `anchor` decides what x means: the left edge, the middle, or the right.
   */
  outline(
    text: string, size: number, x: number, y: number,
    opts?: { anchor?: 'start' | 'middle' | 'end'; tracking?: number },
  ): { d: string; width: number }
}

const cache = new Map<string, Face | null>()

function make(path: string, brand: boolean): Face | null {
  try {
    const font = fontkit.openSync(path)
    const upm: number = font.unitsPerEm || 1000

    const advances = (text: string) => {
      const run = font.layout(text)
      return { run, total: run.positions.reduce((n: number, p: { xAdvance: number }) => n + p.xAdvance, 0) }
    }

    const measure: Face['measure'] = (text, size, tracking = 0) => {
      if (!text) return 0
      const { run, total } = advances(text)
      return (total / upm) * size + tracking * Math.max(0, run.glyphs.length - 1)
    }

    const outline: Face['outline'] = (text, size, x, y, opts = {}) => {
      const tracking = opts.tracking ?? 0
      const width = measure(text, size, tracking)
      if (!text) return { d: '', width: 0 }
      const k = size / upm
      let pen = opts.anchor === 'middle' ? x - width / 2 : opts.anchor === 'end' ? x - width : x
      const parts: string[] = []
      const { run } = advances(text)
      const n = (v: number) => (Math.round(v * 10) / 10).toString()

      run.glyphs.forEach((glyph: { path: { commands: { command: string; args: number[] }[] } }, i: number) => {
        const pos = run.positions[i]
        const ox = pen + (pos.xOffset || 0) * k
        const oy = y - (pos.yOffset || 0) * k
        for (const c of glyph.path.commands) {
          const a = c.args
          const X = (j: number) => n(ox + a[j]! * k)
          const Y = (j: number) => n(oy - a[j]! * k)
          if (c.command === 'moveTo') parts.push(`M${X(0)} ${Y(1)}`)
          else if (c.command === 'lineTo') parts.push(`L${X(0)} ${Y(1)}`)
          else if (c.command === 'quadraticCurveTo') parts.push(`Q${X(0)} ${Y(1)} ${X(2)} ${Y(3)}`)
          else if (c.command === 'bezierCurveTo') parts.push(`C${X(0)} ${Y(1)} ${X(2)} ${Y(3)} ${X(4)} ${Y(5)}`)
          else if (c.command === 'closePath') parts.push('Z')
        }
        pen += (pos.xAdvance / upm) * size + tracking
      })
      return { d: parts.join(''), width }
    }

    return { path, family: String(font.familyName || 'sans'), brand, measure, outline }
  } catch {
    return null
  }
}

function resolve(weight: Weight): Face | null {
  for (const name of BRAND[weight]) {
    const p = join(FONT_DIR, name)
    if (existsSync(p)) { const f = make(p, true); if (f) return f }
  }
  for (const p of SYSTEM[weight]) {
    if (existsSync(p)) { const f = make(p, false); if (f) return f }
  }
  return null
}

/** The face for a weight, or null when this machine has no usable font at all. */
export function face(weight: Weight): Face | null {
  if (!cache.has(weight)) cache.set(weight, resolve(weight))
  return cache.get(weight) ?? null
}

/** The brand file for a weight when it is installed — what the PDF embeds. */
export function brandFontPath(weight: Weight): string | null {
  const f = face(weight)
  return f?.brand ? f.path : null
}

/** For tests: forget what was resolved so an environment change is seen. */
export function resetFonts(): void { cache.clear() }
