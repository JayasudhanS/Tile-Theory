import sharp from 'sharp'
import { storage } from '../storage/index.js'
import { tileFaceSvg } from '../render/tileFace.js'
import { getProduct, getCollection } from '../repo/cache.js'
import { composeBoard, isStrip, type BoardTile } from '../render/boardImage.js'
import { findRepeat } from '../ai/tileStage.js'
import type { ApiProduct } from '../repo/catalogue.js'

/*
  A BOARD, AS A SHARE SHOWS IT.

  The reference "Smart Share" document is built from one repeating unit: the
  board's picture, a card for every tile on it, and the room visualisations
  made from it. Our shares arrive as a flat list of sections, so this module
  folds them into that unit:

    design section  + the render sections that follow it   →  one board
    render section with no design before it                →  a board built
                                                              from its tiles
    anything else (a product, a collection, a brochure…)   →  left alone

  "Follow" means immediately: BoardBuilder and Rendered Mockups both put the
  board first and the mockups it made straight after, which is the only order
  in which the pairing is not a guess.

  Both the PDF and the phone page read this, so they cannot disagree about
  what belongs to which board.
*/

type Loose = Record<string, unknown> & { kind: string }

export interface BoardRender {
  /** The kept mockup's record (name, description, placements, imageKey…). */
  render: {
    id: string; name?: string; description?: string; imageKey: string
    source?: string; placements?: { surface: string; productId: string; size?: string }[]
    productIds?: string[]
  }
  /** The picture as a JPEG — present for the PDF, absent for the page. */
  image?: Buffer
}

export interface BoardSection {
  kind: 'board'
  title: string
  label: 'Moodboard' | 'Free Style design' | 'Mockup'
  productIds: string[]
  renders: BoardRender[]
}

export type FoldedSection = Loose | BoardSection

const isBoard = (s: FoldedSection): s is BoardSection => s.kind === 'board'
export { isBoard }

/** Tiles on a design, in board order, once each. */
function designProductIds(items: unknown): string[] {
  const safe = Array.isArray(items) ? items.filter((i): i is Record<string, unknown> => !!i && typeof i === 'object') : []
  const ordered = [...safe].sort((a, b) => Number(a.z ?? 0) - Number(b.z ?? 0))
  const seen: string[] = []
  for (const i of ordered) {
    if (i.kind === 'material' && typeof i.productId === 'string' && !seen.includes(i.productId)) seen.push(i.productId)
  }
  return seen
}

function asRender(s: Loose): BoardRender | null {
  const r = s.render as BoardRender['render'] | undefined
  if (!r || typeof r !== 'object') return null
  return { render: r, image: s.renderImage as Buffer | undefined }
}

export function foldBoards(sections: Loose[]): FoldedSection[] {
  const out: FoldedSection[] = []
  let current: BoardSection | null = null

  for (const s of sections) {
    if (s.kind === 'design') {
      const d = s.design as { kind?: string; name?: string; items?: unknown } | undefined
      if (!d) { current = null; continue }
      current = {
        kind: 'board',
        title: d.name || 'Moodboard',
        label: d.kind === 'moodboard' ? 'Moodboard' : 'Free Style design',
        productIds: designProductIds(d.items),
        renders: [],
      }
      out.push(current)
      continue
    }

    if (s.kind === 'render') {
      const r = asRender(s)
      if (!r) continue                       /* a draft or a deleted mockup drops out */
      if (current) { current.renders.push(r); continue }
      current = {
        kind: 'board',
        title: r.render.name || 'Mockup',
        label: 'Mockup',
        productIds: [...(r.render.productIds ?? [])],
        renders: [r],
      }
      out.push(current)
      continue
    }

    current = null
    out.push(s)
  }
  return out
}

/* ---------------------------------------------------------------- tile data */

/** What the cards and captions say about a tile — shared by PDF and page. */
export interface TileFacts {
  product: ApiProduct
  title: string
  sizes: string[]
  surface: string
  collection: string
}

/*
  `codeOnly`: the shared PDF names a tile by its CODE alone — the owner's rule,
  so a client quotes the code back rather than a name another brand may share.
  The client's web page and the board picture on it use the code too.
*/
export function tileFacts(productIds: string[], opts: { codeOnly?: boolean } = {}): TileFacts[] {
  const out: TileFacts[] = []
  for (const id of productIds) {
    const p = getProduct(id)
    if (!p) continue
    const sizes = [...new Set([p.size, ...(p.sizes ?? [])].filter(Boolean))]
    const finishes = [...new Set([p.finish, ...(p.finishes ?? [])].filter(Boolean))]
    out.push({
      product: p,
      title: opts.codeOnly ? p.code : p.name,
      sizes,
      surface: finishes.join(', '),
      collection: getCollection(p.collectionId)?.name ?? '-',
    })
  }
  return out
}

/*
  A tile's face for the board: its own photograph first — the board is a
  picture of the tiles, and the photograph is the tile — then its tileable
  surface, then the face the app draws for a tile nobody has shot yet.
*/
export async function tileFace(p: ApiProduct): Promise<Buffer> {
  const keys = [
    p.imageKey && `${p.imageKey}/full.webp`,
    p.textureKey && `${p.textureKey}/full.webp`,
    p.imageKey && `${p.imageKey}/card.webp`,
  ].filter((k): k is string => Boolean(k))

  for (const k of keys) {
    const bytes = await storage.get(k)
    if (bytes && bytes.length > 0) return bytes
  }
  return sharp(Buffer.from(tileFaceSvg(p, 1024))).png().toBuffer()
}

/*
  ONE TILE FOR A STRIP. The board draws a mini format (100 × 300, 75 × 300) as
  two strips, each standing for ONE tile. A photograph of the tile already
  laid would fill a strip with a slice across several tiles, cut off at both
  edges — so for a laid face the strip gets a single tile cut from it: the
  repeat findRepeat measures, placed on the face's own joint lines, and turned
  to lie along the strip.
*/
export async function oneTileOf(face: Buffer): Promise<Buffer> {
  const r = await findRepeat(face).catch(() => null)
  if (!r) return face
  const { data, info } = await sharp(face).removeAlpha().greyscale().raw().toBuffer({ resolveWithObject: true })
  const W = info.width, H = info.height
  const px = Math.round(r.px), py = Math.round(r.py)
  if (px < 8 || py < 8 || px > W || py > H) return face
  /* Where the joints fall: the phase whose lines carry the most edge. */
  const colEdge = new Float64Array(W), rowEdge = new Float64Array(H)
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const i = y * W + x
    colEdge[x] = colEdge[x]! + Math.abs(data[i + 1]! - data[i]!)
  }
  const phase = (edge: Float64Array, period: number, n: number) => {
    let best = 0, at = 0
    for (let p = 0; p < period; p++) {
      let s = 0
      for (let k = p; k < n; k += period) s += edge[k]!
      if (s > best) { best = s; at = p }
    }
    return at
  }
  const x0 = phase(colEdge, px, W)
  /* Rows are measured inside that one column, since columns may be staggered. */
  const xa = Math.min(W - px, x0)
  for (let y = 0; y < H - 1; y++) for (let x = xa; x < xa + px; x++) {
    const i = y * W + x
    rowEdge[y] = rowEdge[y]! + Math.abs(data[i + W]! - data[i]!)
  }
  const y0 = phase(rowEdge, py, H)
  const left = x0 + px <= W ? x0 : Math.max(0, x0 - px)
  const top = y0 + py <= H ? y0 : Math.max(0, y0 - py)
  let tile = sharp(face).extract({ left, top, width: Math.min(px, W - left), height: Math.min(py, H - top) })
  /* A strip lies across the board; a tall tile is turned to lie with it. */
  if (py > px) tile = sharp(await tile.toBuffer()).rotate(90)
  return tile.png().toBuffer()
}

export async function boardTiles(facts: TileFacts[]): Promise<BoardTile[]> {
  const tiles: BoardTile[] = []
  for (const f of facts) {
    const face = await tileFace(f.product)
    const strip = isStrip(f.product.size) && f.product.faceShows === 'laid'
    tiles.push({
      name: f.title,
      surface: f.surface,
      size: f.product.size,
      sizes: f.sizes,
      face: strip ? await oneTileOf(face) : face,
    })
  }
  return tiles
}

/** The finished board picture for a folded board. */
export async function boardImageFor(board: BoardSection, opts: { width?: number; codeOnly?: boolean } = {}): Promise<Buffer | null> {
  const facts = tileFacts(board.productIds, { codeOnly: opts.codeOnly })
  if (facts.length === 0) return null
  return composeBoard(await boardTiles(facts), opts)
}
