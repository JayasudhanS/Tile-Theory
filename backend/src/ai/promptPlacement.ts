/*
  WHERE EACH TILE GOES, READ FROM THE CUSTOMER'S OWN WORDS.

  The customer describes the room and names the tiles in the same breath:

    "make a 10×15 bathroom using the sand diagonal ceramic as wall tile, black
     penny round as a highlighter, chessboard marble as a floor tile and use
     beige marble polished as wall too"

  That is the whole interface — no picker, no tile numbers. So each tile on
  the board is FOUND in the text by its name (in full, without its material
  word, by its code, or by a word only it has — "chessboard", "penny"), and
  its surface is read from the words right after it ("as wall tile", "for the
  floor", "as a highlighter"), or else just before it ("floor in chessboard").

  The result is a surface per tile, or undefined where the words do not say.
  HIGHLIGHT ("highlighter", "border", "accent", "splashback") is returned as
  its own word: it becomes the feature wall when that is free, or an accent —
  decided with the whole board in view (resolvePlacements in ai/mockups.ts).
*/

export type Said = 'Floor' | 'Walls' | 'Feature wall' | 'Left wall' | 'Right wall' | 'Accents' | 'Highlight' | 'Skirting' | 'Shower walls' | 'Backsplash' | 'Floor and walls'

/* Words that say what a tile is made of or its finish, not WHICH tile it is. */
const GENERIC = new Set([
  'tile', 'tiles', 'ceramic', 'marble', 'polished', 'matt', 'matte', 'gloss', 'glossy', 'stone', 'vitrified',
  'porcelain', 'the', 'a', 'an', 'of', 'and', 'with', 'finish', 'series', 'collection', 'mosaic', 'square', 'grid',
])

/* Numbers stay: "Tile-2" is "tile 2", never bare "tile" (Nov 2026: it matched the "tile" of "base tile for wall"). */
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 || /^\d$/.test(w))
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/* "sand diagonal ceramic" matches "sand-diagonal  ceramic" and "Sand Diagonal Ceramic". */
const phraseRe = (ws: string[]) => new RegExp(`\\b${ws.map(esc).join('[\\s\\-_]+')}\\b`, 'i')

/* Surface words, most specific first. Each returns where it was found and what it means. */
const SURFACE_WORDS: [RegExp, Said][] = [
  [/\b(feature|back|accent|tv|headboard|bed\s*back)\s+walls?\b/i, 'Feature wall'],
  [/\bleft(?:[\s-]+(?:hand|side))?\s+walls?\b/i, 'Left wall'],
  [/\bright(?:[\s-]+(?:hand|side))?\s+walls?\b/i, 'Right wall'],
  /*
    A tile's ZONE, before the plain surface words. Nov 2026 bathroom:
    "chessboard marble as base tile for wall" was read as nothing and laid on
    the floor, "n2 … for shower wall only" took every wall, and "s1 as
    countertop back splash" took the whole feature wall.
  */
  /* One tile EVERYWHERE — the floor and every wall (Nov 2026 stress test: "white square gloss everywhere" tiled only the floor). */
  [/\b(everywhere|all\s+over|throughout|floors?\s*(?:and|&)\s*walls?|walls?\s*(?:and|&)\s*floors?)\b/i, 'Floor and walls'],
  [/\b(skirting|base\s*(?:tiles?|boards?)|baseboards?|wall\s*base|cove\s*base|plinth)\b/i, 'Skirting'],
  [/\bshower(?:\s+(?:walls?|area|cubicle|enclosure|zone|stall|cabin))?\b/i, 'Shower walls'],
  [/\b(?:(?:counter\s*top|countertop|counter|vanity|kitchen|basin|sink)\s+)?(?:splash\s*back|back\s*splash)\b/i, 'Backsplash'],
  [/\b(highlight(?:er|ers|ing)?|border|band|accents?|niche)\b/i, 'Highlight'],
  [/\b(floor(?:ing|s)?|ground)\b/i, 'Floor'],
  [/\b(walls?|cladding|dado)\b/i, 'Walls'],
]

function firstSurface(text: string, fromEnd = false): Said | undefined {
  let best: { start: number; end: number; said: Said } | undefined
  for (const [re, said] of SURFACE_WORDS) {
    const g = new RegExp(re.source, 'gi')
    for (const m of text.matchAll(g)) {
      const start = m.index!, end = start + m[0].length
      /*
        "feature wall" also contains "wall": reading forward the phrase that
        STARTS first wins; reading backward the one that ENDS last, and of two
        ending together the longer — so the specific phrase always wins.
      */
      const better = !best || (fromEnd
        ? end > best.end || (end === best.end && start < best.start)
        : start < best.start || (start === best.start && end > best.end))
      if (better) best = { start, end, said }
      if (!fromEnd) break
    }
  }
  return best?.said
}

export interface NamedTile { name: string; code?: string; /** The admin's Application ("Floor", "Wall & floor") — the default where the words are silent. */ category?: string }

/* Where each tile is mentioned: [start, end) of its best (longest) match, or null. */
export function findMentions(text: string, tiles: NamedTile[]): ({ start: number; end: number } | null)[] {
  const distinct = tiles.map((t) => words(t.name).filter((w) => !GENERIC.has(w)))
  /* A word that names only ONE tile on this board is enough to find it ("chessboard", "penny"). */
  const count = new Map<string, number>()
  distinct.forEach((ws) => new Set(ws).forEach((w) => count.set(w, (count.get(w) ?? 0) + 1)))
  return tiles.map((t, i) => {
    const all = words(t.name)
    const candidates: string[][] = [all, distinct[i]!]
    if (t.code) candidates.push(words(t.code))
    for (const w of distinct[i]!) if (w.length >= 4 && count.get(w) === 1) candidates.push([w])
    let best: { start: number; end: number; len: number } | null = null
    for (const ws of candidates) {
      /* A name made only of generic words ("tile", "marble") is no name: it would match anywhere. */
      if (!ws.length || ws.every((w) => GENERIC.has(w))) continue
      const m = phraseRe(ws).exec(text)
      if (m && (!best || m[0].length > best.len)) best = { start: m.index, end: m.index + m[0].length, len: m[0].length }
    }
    return best ? { start: best.start, end: best.end } : null
  })
}

export function surfacesFromNames(text: string, tiles: NamedTile[]): (Said | undefined)[] {
  const src = text ?? ''
  const at = findMentions(src, tiles)
  const starts = at.filter(Boolean).map((m) => m!.start).sort((a, b) => a - b)
  const ends = at.filter(Boolean).map((m) => m!.end)
  return at.map((m) => {
    if (!m) return undefined
    /* AFTER the name, up to the next tile named or the end of the sentence: "… as wall tile," */
    const next = starts.find((s) => s > m.start) ?? src.length
    let after = src.slice(m.end, next)
    /* …and no further than its own clause: in "floor in chessboard, walls with sand diagonal" the walls are not chessboard's. */
    const stop = after.search(/[.;!?,:]/)
    if (stop >= 0) after = after.slice(0, stop)
    const fwd = firstSurface(after)
    if (fwd) return fwd
    /* …or BEFORE it, back to the previous tile named or the last comma: "floor in chessboard". */
    const prevEnd = Math.max(0, ...ends.filter((e) => e <= m.start))
    let before = src.slice(prevEnd, m.start)
    const cut = Math.max(before.lastIndexOf(','), before.lastIndexOf('.'), before.lastIndexOf(';'))
    if (cut >= 0) before = before.slice(cut + 1)
    return firstSurface(before, true)
  })
}
