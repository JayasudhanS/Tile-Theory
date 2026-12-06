import type { Design, DesignItem } from './types'

/*
  THE TRAY LAYOUT — where each tile sample lies on a moodboard's wooden tray.

  A rect is in PER CENT of the tray's floor (inside its rim): x, y from the
  top-left, w, h its size. Each sample also carries the tile SIZE it stands
  for ("600x1200", in mm) — the label reads it, and it sets the sample's
  proportions when the owner types a size in.

  Saved boards keep this exactly: design items store the rect as FRACTIONS
  (0–1, what the PDF expects) and are marked `tray: true`. A board saved
  before the tray existed has no mark and is laid out afresh with the
  standard arrangement for its tile count.
*/

export interface Rect { x: number; y: number; w: number; h: number }
export interface Piece extends Rect { size: string; surface?: string }
export interface Layout { ids: string[]; at: Record<string, Piece> }

/* The floor is a touch wider than tall (the tray photo is 1162 × 1132). */
export const FLOOR_ASPECT = 1.03

/*
  The standard arrangement by count — [x, y, w, h]. Four is the owner's
  drawing: a tall floor slab, the walls beside it, a feature piece below,
  accents along the front.
*/
const LAYOUTS: Record<number, [number, number, number, number][]> = {
  1: [[10, 10, 80, 80]],
  2: [[4, 6, 46, 86], [54, 16, 42, 58]],
  3: [[4, 4, 44, 74], [52, 6, 44, 42], [54, 53, 40, 40]],
  4: [[4, 4, 42, 68], [50, 8, 46, 36], [53, 50, 38, 28], [25, 78, 52, 19]],
  5: [[3, 3, 40, 60], [47, 4, 50, 31], [47, 39, 24, 29], [74, 39, 23, 29], [18, 69, 62, 27]],
  6: [[3, 3, 38, 56], [45, 3, 52, 29], [45, 36, 25, 26], [73, 36, 24, 26], [3, 63, 44, 34], [51, 66, 46, 31]],
  7: [[3, 3, 30, 46], [36, 3, 30, 46], [69, 3, 28, 46], [3, 53, 22, 44], [28, 53, 22, 44], [53, 53, 22, 44], [78, 53, 19, 44]],
  8: [[3, 3, 22, 45], [27, 3, 22, 45], [51, 3, 22, 45], [75, 3, 22, 45], [3, 52, 22, 45], [27, 52, 22, 45], [51, 52, 22, 45], [75, 52, 22, 45]],
}

export function presetRect(i: number, n: number): Rect {
  const row = LAYOUTS[Math.max(1, Math.min(n, 8))] ?? LAYOUTS[8]!
  const [x, y, w, h] = row[Math.min(i, row.length - 1)]!
  return { x, y, w, h }
}

/** Every sample back in the standard arrangement, keeping its size. */
export function arrange(ids: string[], at: Record<string, Piece>, sizeOf: (id: string) => string): Layout {
  const next: Record<string, Piece> = {}
  ids.forEach((id, i) => { next[id] = { ...presetRect(i, ids.length), size: at[id]?.size ?? sizeOf(id) } })
  return { ids, at: next }
}

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Keep a rect on the floor, and no smaller than a readable sample. */
export function fit(r: Rect): Rect {
  const w = clamp(r.w, 8, 100)
  const h = clamp(r.h, 8, 100)
  return { w, h, x: clamp(r.x, 0, 100 - w), y: clamp(r.y, 0, 100 - h) }
}

/** "600x1200" → [600, 1200], or null. */
export function parseSize(size: string): [number, number] | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*$/i.exec(size)
  if (!m) return null
  const a = Number(m[1]); const b = Number(m[2])
  return a > 0 && b > 0 ? [a, b] : null
}

const MM_PER_FT = 304.8

/** A number as short as it can honestly be: whole, or to two places. */
const trim = (v: number) => String(Math.round(v * 100) / 100)

/*
  ONE LENGTH IN FEET, AS A SHOWROOM WOULD SAY IT — FEET IS THE DEFAULT UNIT.

  Snapped to the nearest quarter foot when it is within 3 % of one, because
  that is the trade name: 300 mm is "1 ft" (it is 0.98), 600 mm "2 ft", 75 mm
  "0.25 ft". Anything else is exact to two places, so 800 mm is 2.62 ft and
  never a flattering 2.5 — a salesperson quotes from this label.
  (The backend says sizes the same way to the image model: ai/tileRules.ts.)
*/
function snap(v: number): string {
  const q = Math.round(v * 4) / 4
  return q > 0 && Math.abs(v - q) / v <= 0.03 ? String(q) : trim(v)
}

/** "600x1200" → "2 × 4 ft"; "800x800" → "2.62 × 2.62 ft"; "75x300" → "0.25 × 1 ft". */
export function feet(size: string): string {
  const p = parseSize(size)
  if (!p) return size
  const [a, b] = p
  return `${snap(a / MM_PER_FT)} × ${snap(b / MM_PER_FT)} ft`
}

/** "600x1200" → "600 × 1200 mm" — the catalogue's own unit, never rounded. */
export function millimetres(size: string): string {
  const p = parseSize(size)
  return p ? `${p[0]} × ${p[1]} mm` : size
}

/** "600x1200" → "2 × 4 ft (600 × 1200 mm)": feet first, the exact millimetres beside. */
export function sizeLabel(size: string): string {
  const p = parseSize(size)
  return p ? `${feet(size)} (${millimetres(size)})` : size
}

/** Reshape a sample to a tile's proportions, keeping its width and its place. */
export function reshape(r: Rect, size: string): Rect {
  const p = parseSize(size)
  if (!p) return r
  const [w, h] = p
  let nw = r.w
  let nh = nw * (h / w) * FLOOR_ASPECT
  if (nh > 96) { nh = 96; nw = nh * (w / h) / FLOOR_ASPECT }
  return fit({ x: r.x, y: r.y, w: nw, h: nh })
}

/** A saved board's layout — its own if it has one, the standard one if not. */
export function layoutOf(design: Pick<Design, 'items'>, sizeOf: (id: string) => string): Layout {
  const items = [...design.items].sort((a, b) => a.z - b.z)
    .filter((it) => it.kind === 'material' && it.productId)
  const ids: string[] = []
  for (const it of items) if (!ids.includes(it.productId!)) ids.push(it.productId!)
  const onTray = items.length > 0 && items.every((it) => (it as DesignItem & { tray?: boolean }).tray)
  if (!onTray) return arrange(ids, {}, sizeOf)
  const at: Record<string, Piece> = {}
  for (const it of items) {
    if (at[it.productId!]) continue
    at[it.productId!] = {
      ...fit({ x: it.x * 100, y: it.y * 100, w: it.w * 100, h: it.h * 100 }),
      size: (it as DesignItem & { size?: string }).size || sizeOf(it.productId!),
      ...(it.surface ? { surface: it.surface } : {}),
    }
  }
  return { ids, at }
}

/** A layout as design items: fractions, in board order, marked as a tray. */
export function toItems(layout: Layout): DesignItem[] {
  return layout.ids.map((productId, i) => {
    const p = layout.at[productId] ?? { ...presetRect(i, layout.ids.length), size: '' }
    return {
      id: `t${i}-${productId}`,
      kind: 'material',
      productId,
      x: p.x / 100, y: p.y / 100, w: p.w / 100, h: p.h / 100,
      rot: 0, z: i,
      tray: true,
      size: p.size,
      ...(p.surface ? { surface: p.surface } : {}),
    }
  })
}
