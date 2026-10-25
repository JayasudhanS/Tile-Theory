import sharp, { type OverlayOptions } from 'sharp'
import { face as loadFace, type Face } from './fonts.js'

/*
  THE MOODBOARD IMAGE — the board as a printed sheet, not as the tray it was
  built on.

  Modelled on the reference "Smart Share" boards, measured off one of them
  rather than eyeballed (2160 × 3240, 2:3):

    ground      #372f2d, a warm charcoal; every tile is the only colour on it
    margins     195 px either side, 176 px above, 99 px under the last baseline
    columns     two, in the ratio 2 : 1, 92 px apart — a wide one for the hero
    panels      each at its tile's own proportions, corners rounded to 78 px;
                a mini format (75 × 300) is drawn as two staggered strips
    captions    NAME in bold capitals, centred under the panel, and the surface
                and every format beneath it — on one line when it fits
    bottoms     the two columns end together: the shorter one spends its slack
                in the gaps between its panels, not in a ragged edge

  The layout is a pure function of the tiles and a text-measuring callback, so
  its geometry is tested without a font or an image library.
*/

export interface BoardTile {
  name: string
  /** The finish / surface — "Super Matt", "Glossy, Matt". */
  surface: string
  /** The tile's own format, "600x1200" — drives the panel's proportions. */
  size: string
  /** Every format it is made in, the tile's own included. */
  sizes: string[]
  /** The picture to paint in the panel, in any format sharp reads. */
  face: Buffer
}

export const BOARD_W = 2160
export const BOARD_H = 3240

const M = {
  ground: '#372f2d',
  ink: '#fbf8f4',
  marginX: 195,
  top: 176,
  bottom: 99,
  gutter: 92,
  radius: 78,
  capTop: 38,
  nameSize: 24,
  detailSize: 17.5,
  capHeight: 0.7,
  gapAfter: 37,
  surfaceDrop: 57,
  sizesDrop: 41,
  lineDrop: 20,
  stripAspect: 4,
  stripWidth: 0.855,
  stripGap: 8,
  maxExtraGap: 330,
  minAspect: 0.5,
  maxAspect: 2,
} as const

export type Measure = (text: string, size: number, bold: boolean) => number

export interface CaptionRun { text: string; size: number; bold: boolean }
export interface CaptionLine { runs: CaptionRun[]; cx: number; baseline: number }

export interface Panel {
  tile: number
  x: number; y: number; w: number; h: number
  radius: number
  strip: boolean
}

export interface BoardLayout {
  panels: Panel[]
  captions: CaptionLine[]
  scale: number
  columns: number
}

/* --------------------------------------------------------------- the tile */

function parseSize(size: string): [number, number] | null {
  const m = /(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)/i.exec(size ?? '')
  if (!m) return null
  const w = Number(m[1])
  const h = Number(m[2])
  return w > 0 && h > 0 ? [w, h] : null
}

/** Width over height, held inside a range a column can actually carry. */
export function aspectOf(size: string): number {
  const d = parseSize(size)
  if (!d) return 1
  return Math.min(M.maxAspect, Math.max(M.minAspect, d[0] / d[1]))
}

/** A mini format — 75 × 300, 80 × 400 — reads as a strip, not as a panel. */
export function isStrip(size: string): boolean {
  const d = parseSize(size)
  if (!d) return false
  const lo = Math.min(d[0], d[1])
  const hi = Math.max(d[0], d[1])
  return lo <= 120 && hi / lo >= 3
}

const formatSize = (s: string) => {
  const d = parseSize(s)
  return d ? `${d[0]}x${d[1]}mm` : s
}

function uniqueSizes(t: BoardTile): string[] {
  const out: string[] = []
  for (const s of [t.size, ...t.sizes]) {
    const f = formatSize(String(s).trim())
    if (f && !out.includes(f)) out.push(f)
  }
  return out
}

/* ---------------------------------------------------------------- captions */

/** Greedy wrap on commas and spaces, so a list of formats breaks between them. */
function wrap(text: string, max: number, size: number, bold: boolean, measure: Measure): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w
    if (cur && measure(next, size, bold) > max) { lines.push(cur); cur = w } else cur = next
  }
  if (cur) lines.push(cur)
  return lines
}

interface Cap {
  lines: { runs: CaptionRun[]; baseline: number }[]
  /** The last baseline, measured from the panel's bottom edge. */
  last: number
}

function captionFor(t: BoardTile, slot: number, measure: Measure): Cap {
  const name = t.name.trim().toUpperCase()
  const surface = t.surface.trim()
  const sizes = uniqueSizes(t).join(', ')
  const nameBase = M.capTop + M.nameSize * M.capHeight

  const tail = [surface, sizes].filter(Boolean).join(' / ')
  const inline = tail ? ` / ${tail}` : ''
  const fits = measure(name, M.nameSize, true) + measure(inline, M.detailSize, false) <= slot * 0.98

  if (fits) {
    const runs: CaptionRun[] = [{ text: name, size: M.nameSize, bold: true }]
    if (inline) runs.push({ text: inline, size: M.detailSize, bold: false })
    return { lines: [{ runs, baseline: nameBase }], last: nameBase }
  }

  const lines: Cap['lines'] = []
  let base = nameBase
  const nameLines = wrap(name, slot * 0.98, M.nameSize, true, measure)
  nameLines.forEach((text, i) => {
    if (i > 0) base += M.nameSize + 6
    lines.push({ runs: [{ text, size: M.nameSize, bold: true }], baseline: base })
  })
  if (surface) {
    base += M.surfaceDrop
    lines.push({ runs: [{ text: surface, size: M.detailSize, bold: false }], baseline: base })
  }
  if (sizes) {
    wrap(sizes, slot * 0.96, M.detailSize, false, measure).forEach((text, i) => {
      base += i === 0 ? (surface ? M.sizesDrop : M.surfaceDrop) : M.lineDrop
      lines.push({ runs: [{ text, size: M.detailSize, bold: false }], baseline: base })
    })
  }
  return { lines, last: base }
}

/* ------------------------------------------------------------------ layout */

interface Item { aspect: number; strip: boolean }

/** The panel's height for a slot width at a scale. */
function panelHeight(item: Item, slot: number, s: number): number {
  if (item.strip) {
    const sw = slot * M.stripWidth * s
    return (sw / M.stripAspect) * 2 + M.stripGap * s
  }
  return (slot * s) / item.aspect
}

interface Arranged extends BoardLayout {
  /** Total painted area — what a template is judged on. */
  area: number
  /** How far apart the columns end, before the gaps were opened. */
  imbalance: number
}

/** One way of cutting the page into columns, with the tiles dealt into it. */
function arrange(tiles: BoardTile[], measure: Measure, ratios: number[]): Arranged {
  const n = tiles.length
  const contentW = BOARD_W - M.marginX * 2
  const availH = BOARD_H - M.bottom - M.top

  const cols = ratios.length
  const sum = ratios.reduce((a, b) => a + b, 0)
  const room = contentW - M.gutter * (cols - 1)
  const slots = cols === 1
    ? [(contentW - M.gutter) * (2 / 3)]
    : ratios.map((r) => (room * r) / sum)

  const slotX: number[] = []
  if (cols === 1) slotX.push((BOARD_W - slots[0]!) / 2)
  else {
    let x = M.marginX
    for (const w of slots) { slotX.push(x); x += w + M.gutter }
  }

  const items: Item[] = tiles.map((t) => ({ aspect: aspectOf(t.size), strip: isStrip(t.size) }))

  /* Captions depend on the slot a tile lands in, so they are built per slot. */
  const capCache = new Map<string, Cap>()
  const capIn = (i: number, c: number): Cap => {
    const k = `${i}:${c}`
    let v = capCache.get(k)
    if (!v) { v = captionFor(tiles[i]!, slots[c]!, measure); capCache.set(k, v) }
    return v
  }

  const members = (assign: number[], c: number) =>
    assign.map((a, i) => (a === c ? i : -1)).filter((i) => i >= 0)

  /* What a column's captions and gaps cost, which does not scale with s. */
  const fixedOf = (idx: number[], c: number) =>
    idx.reduce((sum, i, k) => {
      const cap = capIn(i, c)
      return sum + (k < idx.length - 1 ? cap.last + M.gapAfter : cap.last)
    }, 0)

  interface Eval { s: number; used: number[]; imbalance: number }
  const evaluate = (assign: number[]): Eval => {
    let s = 1
    for (let c = 0; c < cols; c++) {
      const idx = members(assign, c)
      if (idx.length === 0) continue
      const panels = idx.reduce((sum, i) => sum + panelHeight(items[i]!, slots[c]!, 1), 0)
      s = Math.min(s, (availH - fixedOf(idx, c)) / panels)
    }
    s = Math.max(0.3, Math.min(1, s))
    const used: number[] = []
    for (let c = 0; c < cols; c++) {
      const idx = members(assign, c)
      const panels = idx.reduce((sum, i) => sum + panelHeight(items[i]!, slots[c]!, s), 0)
      used.push(idx.length ? panels + fixedOf(idx, c) : 0)
    }
    const filled = used.filter((u) => u > 0)
    return { s, used, imbalance: filled.length ? Math.max(...filled) - Math.min(...filled) : 0 }
  }

  /*
    Every way of dealing the tiles into the columns, the hero staying first.
    With at most eight tiles and three columns that is a few thousand
    arrangements — a millisecond of work for the best one rather than a
    plausible one. Bigger panels win; among equals, the columns that end
    closest together.
  */
  let best: { assign: number[]; ev: Eval; score: number } | null = null
  const total = Math.pow(cols, Math.max(0, n - 1))
  for (let m = 0; m < total; m++) {
    const assign = [0]
    let v = m
    for (let i = 1; i < n; i++) { assign.push(v % cols); v = Math.floor(v / cols) }
    if (cols > 1 && new Set(assign).size < Math.min(cols, n)) continue
    const ev = evaluate(assign)
    const score = ev.s * 100000 - ev.imbalance
    if (!best || score > best.score) best = { assign, ev, score }
  }
  const fallback = tiles.map(() => 0)
  const pick = best ?? { assign: fallback, ev: evaluate(fallback), score: 0 }
  const { s } = pick.ev

  /*
    Slack goes between panels, so the columns finish together — up to a
    point: two tiles a page apart read as unrelated, so past maxExtraGap what
    is left stays below, and the whole composition is centred in the page.
  */
  const slack = pick.ev.used.map((u) => Math.max(0, availH - u))
  const extras = pick.ev.used.map((_u, c) => {
    const k = members(pick.assign, c).length
    return k > 1 ? Math.min(M.maxExtraGap, slack[c]! / (k - 1)) : 0
  })
  /* The composition is centred by what it ACTUALLY occupies once the gaps have
     been opened — centring by the packed height pushed a nearly-full page down
     by the very slack the gaps had already spent. */
  const occupied = pick.ev.used.map((u, c) => u + extras[c]! * Math.max(0, members(pick.assign, c).length - 1))
  const shift = Math.max(0, (availH - Math.max(...occupied)) / 2)

  const panels: Panel[] = []
  const captions: CaptionLine[] = []

  for (let c = 0; c < cols; c++) {
    const idx = members(pick.assign, c)
    if (idx.length === 0) continue
    const extra = extras[c]!
    const slot = slots[c]!
    const cx = slotX[c]! + slot / 2
    let y = M.top + shift

    for (const i of idx) {
      const item = items[i]!
      const ph = panelHeight(item, slot, s)
      const pw = slot * s
      if (item.strip) {
        const sw = slot * M.stripWidth * s
        const sh = sw / M.stripAspect
        panels.push({ tile: i, x: cx + pw / 2 - sw, y, w: sw, h: sh, radius: 0, strip: true })
        panels.push({ tile: i, x: cx - pw / 2, y: y + sh + M.stripGap * s, w: sw, h: sh, radius: 0, strip: true })
      } else {
        panels.push({
          tile: i, x: cx - pw / 2, y, w: pw, h: ph,
          radius: Math.min(M.radius, Math.min(pw, ph) * 0.12), strip: false,
        })
      }
      const cap = capIn(i, c)
      for (const line of cap.lines) captions.push({ runs: line.runs, cx, baseline: y + ph + line.baseline })
      y += ph + cap.last + M.gapAfter + extra
    }
  }

  const area = panels.reduce((sum, p) => sum + p.w * p.h, 0)
  return { panels, captions, scale: s, columns: cols, area, imbalance: pick.ev.imbalance }
}

/*
  The templates the page can be cut into, and what each costs to choose.

  The reference board is 2 : 1 — a wide column for the hero and a narrow one
  beside it — and that is the look to keep whenever it uses the page about as
  well as the alternatives. Seven tiles in 2 : 1 shrink to postage stamps,
  though, and a board of stamps is not a better board than one cut evenly, so
  the others are tried and the penalties say how much better they must be.
*/
const TEMPLATES: { ratios: number[]; penalty: number }[] = [
  { ratios: [2, 1], penalty: 0 },
  { ratios: [1, 1], penalty: 120_000 },
  { ratios: [1, 1, 1], penalty: 240_000 },
]

export function layoutBoard(tiles: BoardTile[], measure: Measure): BoardLayout {
  const n = tiles.length
  if (n === 0) return { panels: [], captions: [], scale: 1, columns: 0 }
  if (n === 1) {
    const { area: _a, imbalance: _i, ...layout } = arrange(tiles, measure, [1])
    return layout
  }

  let best: Arranged | null = null
  let bestScore = -Infinity
  for (const t of TEMPLATES) {
    if (t.ratios.length > n) continue
    const a = arrange(tiles, measure, t.ratios)
    /* Painted area is the point; an unevenly ended page wastes about half a
       column's width of it for every pixel the columns differ by. */
    const score = a.area - a.imbalance * 400 - t.penalty
    if (score > bestScore) { bestScore = score; best = a }
  }
  const { area: _area, imbalance: _imbalance, ...layout } = best!
  return layout
}

/* ----------------------------------------------------------------- drawing */

function fontMeasure(regular: Face | null, bold: Face | null): Measure {
  return (text, size, isBold) => {
    const f = isBold ? bold : regular
    return f ? f.measure(text, size) : text.length * size * (isBold ? 0.66 : 0.6)
  }
}

function captionSvg(lines: CaptionLine[], regular: Face | null, bold: Face | null): string {
  const paths: string[] = []
  const texts: string[] = []
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string))
  const widthOf = (r: CaptionRun) => {
    const f = r.bold ? bold : regular
    return f ? f.measure(r.text, r.size) : r.text.length * r.size * (r.bold ? 0.66 : 0.6)
  }

  for (const line of lines) {
    const widths = line.runs.map(widthOf)
    let x = line.cx - widths.reduce((a, b) => a + b, 0) / 2
    line.runs.forEach((r, i) => {
      const f = r.bold ? bold : regular
      if (f) paths.push(f.outline(r.text, r.size, x, line.baseline).d)
      else {
        texts.push(
          `<text x="${x.toFixed(1)}" y="${line.baseline.toFixed(1)}" font-size="${r.size}" ` +
          `font-weight="${r.bold ? 800 : 500}" font-family="Montserrat, 'Segoe UI', Arial, sans-serif">${esc(r.text)}</text>`,
        )
      }
      x += widths[i]!
    })
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${BOARD_W}" height="${BOARD_H}">` +
    `<g fill="${M.ink}">${paths.length ? `<path d="${paths.join('')}"/>` : ''}${texts.join('')}</g></svg>`
}

async function paintPanel(face: Buffer, w: number, h: number, radius: number): Promise<Buffer> {
  const pw = Math.max(2, Math.round(w))
  const ph = Math.max(2, Math.round(h))
  const base = await sharp(face, { failOn: 'none' })
    .rotate()
    .resize(pw, ph, { fit: 'cover', position: 'centre' })
    .toBuffer()
  if (radius <= 0.5) return base
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}">` +
    `<rect width="${pw}" height="${ph}" rx="${radius}" ry="${radius}" fill="#fff"/></svg>`,
  )
  return sharp(base).ensureAlpha().composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer()
}

/**
 * Composes the board. `width` scales the finished picture down (the PDF does
 * not need 2160 px); the proportions are always 2 : 3.
 */
export async function composeBoard(tiles: BoardTile[], opts: { width?: number } = {}): Promise<Buffer> {
  const regular = loadFace('regular')
  const bold = loadFace('bold')
  const layout = layoutBoard(tiles, fontMeasure(regular, bold))

  const layers: OverlayOptions[] = []
  for (const p of layout.panels) {
    const tile = tiles[p.tile]
    if (!tile) continue
    layers.push({
      input: await paintPanel(tile.face, p.w, p.h, p.radius),
      left: Math.round(p.x),
      top: Math.round(p.y),
    })
  }
  layers.push({ input: Buffer.from(captionSvg(layout.captions, regular, bold)), left: 0, top: 0 })

  const out = await sharp({
    create: { width: BOARD_W, height: BOARD_H, channels: 3, background: M.ground },
  })
    .composite(layers)
    .jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
    .toBuffer()

  const w = opts.width && opts.width < BOARD_W ? Math.round(opts.width) : 0
  if (!w) return out
  return sharp(out).resize(w).jpeg({ quality: 88, chromaSubsampling: '4:4:4' }).toBuffer()
}
