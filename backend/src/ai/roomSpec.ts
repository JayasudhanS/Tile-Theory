import { sizeOf } from './tileStage.js'

/*
  HOW BIG IS THE ROOM — read from the brief, never left to the model.

  "A 10 x 10 ft bathroom" used to reach the image model as words only, and the
  tile layout it was shown was always the same 4.4 x 5.2 m box — so a 1 ft tile
  in a "10 x 10 ft room" came back as whatever grid the box happened to hold.
  The room's size is now read here, BEFORE anything is drawn:

    stated     "10 x 10 ft", "12' x 15'", "3.5 by 4 m", "120 sq ft", and
               "10 x 10 room" (bare numbers beside a room word are feet, the
               way a showroom says it). A third number is the ceiling height.
    unstated   the usual proportions of that kind of room (a bathroom is not
               drawn in a living room's box), or the showroom default.

  The tile layout (ai/tileStage.ts) is then drawn in exactly that room, the
  brief states the counts ("exactly 10 tiles across and 10 deep"), and a 360°
  made from the mockup is drawn in the SAME room — so the flat picture and the
  panorama hold the same number of tiles.

  A tile size said in words ("1 x 1 ft tiles", "600x600 mm floor tile") is
  read too: what the person typed for this picture wins over the catalogue.
*/

export interface RoomSpec {
  widthM: number
  depthM: number
  heightM: number
  /** True when the brief gave the size; false when it is the usual size of such a room. */
  stated: boolean
  /** The size as the person would say it: "10 × 10 ft" or "3.5 × 4 m". */
  label: string
}

/*
  THE TILE TRADE'S FOOT: 300 mm. Every catalogue tile is sized in millimetres
  and sold by the foot at 300 mm = 1 ft (600 × 600 is "2 × 2 ft", 2100 × 900
  is "7 × 3 ft"), so a room said in feet is measured in that same foot. With
  the surveyor's 304.8 mm a 16 × 16 ft room held 16.3 × 16.3 tiles of "1 × 1 ft"
  — a sliver of a tile at each far edge in the layout, and "16.3" in the brief
  and on the moodboard — where the salesperson and the client both count 16.
  The room is 1.6 % smaller than a surveyor's; nothing a picture shows.
*/
const FT = 0.3
const IN = 0.0254

/* The usual proportions of each kind of room, when the brief gives no size. */
export const TYPICAL_ROOMS: Record<string, { widthM: number; depthM: number; heightM: number }> = {
  bathroom: { widthM: 2.8, depthM: 3.4, heightM: 2.7 },
  kitchen: { widthM: 3.8, depthM: 4.4, heightM: 2.8 },
  bedroom: { widthM: 4.0, depthM: 4.6, heightM: 2.8 },
  living: { widthM: 5.0, depthM: 6.0, heightM: 2.9 },
  dining: { widthM: 4.0, depthM: 4.8, heightM: 2.8 },
  parking: { widthM: 6.0, depthM: 7.0, heightM: 3.0 },
  /* The room every tile layout was drawn in before sizes were read. */
  default: { widthM: 4.4, depthM: 5.2, heightM: 2.7 },
}

/* Words that mean one of the rooms above. */
const ROOM_WORDS: [RegExp, keyof typeof TYPICAL_ROOMS][] = [
  [/\b(bath|bathroom|washroom|toilet|shower|powder room|restroom)\b/i, 'bathroom'],
  [/\b(kitchen|pantry)\b/i, 'kitchen'],
  [/\b(bed|bedroom)\b/i, 'bedroom'],
  [/\b(living|lounge|drawing|family room|hall)\b/i, 'living'],
  [/\b(dining)\b/i, 'dining'],
  [/\b(parking|garage|porch|car ?port)\b/i, 'parking'],
]

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const round2 = (v: number) => Math.round(v * 100) / 100
const tidy = (v: number) => String(Math.round(v * 10) / 10).replace(/\.0$/, '')

type Unit = 'ft' | 'in' | 'm' | 'cm' | 'mm'
/* A unit must END there ("10 x 10 marble" is not metres), and "in" before
   "a/the bathroom" is the word, not inches. */
const UNIT = String.raw`((?:feet|foot|ft|inches|inch|metres|meters|metre|meter|mtrs?|m|cm|mm)(?![a-z])|in(?![a-z])(?!\s+(?:a|an|the|my|our|this|that|which|one)\b)|['′"″])`
const unitOf = (raw: string | undefined): Unit | null => {
  const u = (raw ?? '').toLowerCase()
  if (!u) return null
  if (/^(feet|foot|ft|'|′)$/.test(u)) return 'ft'
  if (/^(inches|inch|in|"|″)$/.test(u)) return 'in'
  if (/^(metres|meters|metre|meter|mtrs?|m)$/.test(u)) return 'm'
  return u === 'cm' ? 'cm' : u === 'mm' ? 'mm' : null
}
const metres = (v: number, u: Unit) => (u === 'ft' ? v * FT : u === 'in' ? v * IN : u === 'cm' ? v / 100 : u === 'mm' ? v / 1000 : v)

const NUM = String.raw`(\d+(?:\.\d+)?)`
/* 10 x 12 ft · 10ft x 12ft · 10' x 12' · 10 by 12 feet · 10 x 12 x 9 ft */
const DIMS = new RegExp(
  `${NUM}\\s*${UNIT}?\\s*(?:x|×|\\*|by)\\s*${NUM}\\s*${UNIT}?(?:\\s*(?:x|×|\\*|by)\\s*${NUM}\\s*${UNIT}?)?`, 'gi')
const AREA = new RegExp(`${NUM}\\s*(?:sq\\.?\\s*(?:ft|feet|foot)|sqft|square\\s*(?:feet|foot)|sq\\.?\\s*(?:m|metres?|meters?)|sqm|square\\s*(?:metres?|meters?))`, 'i')

const TILE_WORD = /\b(tiles?|slabs?|planks?|mosaics?)\b/i
const ROOM_WORD_EXACT = /\b(room|bathroom|bedroom|kitchen|hall|lounge|space|area|floor area|balcony|porch|garage|parking|lobby|office|shop|showroom|toilet|washroom|foyer|veranda|terrace)\b/i

/*
  A ROOM WORD, typed in a hurry: "bathrom", "bedrom", "kitchn", "livng room".
  Customers type on a showroom iPad; "mak a bathrom 9x9" lost its size and was
  drawn in the usual room (Nov 2026 stress test). A word within one letter of
  a room word (two for the long ones) counts.
*/
const ROOM_NAMES = ['bathroom', 'bedroom', 'kitchen', 'washroom', 'showroom', 'living', 'lounge', 'toilet', 'balcony', 'garage', 'office', 'foyer', 'veranda', 'terrace', 'lobby', 'hall', 'room']
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0]![j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
  return d[a.length]![b.length]!
}
const nearRoomWord = (text: string) => text.toLowerCase().split(/[^a-z]+/).some((w) => w.length >= 4 && ROOM_NAMES.some((r) => r.length >= 5 && Math.abs(w.length - r.length) <= 2 && editDistance(w, r) <= (r.length >= 7 ? 2 : 1)))
const ROOM_WORD = { test: (text: string) => ROOM_WORD_EXACT.test(text) || nearRoomWord(text) }

interface Found {
  a: number; b: number; c: number | null
  unit: Unit | null
  /** The few words either side, to tell a room from a tile. */
  before: string; after: string
}

function dimensions(text: string): Found[] {
  const out: Found[] = []
  for (const m of text.matchAll(DIMS)) {
    const units = [m[2], m[4], m[6]].map(unitOf)
    /* One unit said once covers every number: "10 x 12 ft". */
    const unit = units[1] ?? units[0] ?? units[2] ?? null
    const at = m.index ?? 0
    out.push({
      a: Number(m[1]), b: Number(m[3]), c: m[5] ? Number(m[5]) : null, unit,
      before: text.slice(Math.max(0, at - 28), at),
      after: text.slice(at + m[0].length, at + m[0].length + 28),
    })
  }
  return out
}

/* Is this "A x B" a tile rather than a room? */
function isTile(f: Found): boolean {
  if (f.unit === 'mm' || f.unit === 'cm' || f.unit === 'in') return true
  /* "…ft tiles", "tiles of 2 x 2 ft", "tile size 1 x 1 ft". */
  /* "tile 1", "tile #2" names one of the board's tiles — it is not a tile size. */
  if (/^\W{0,3}(?:\w+\W+){0,2}?(tiles?|slabs?|planks?|mosaics?)\b(?!\s*#?\s*\d)/i.test(f.after) && !ROOM_WORD.test(f.after.split(TILE_WORD)[0] ?? '')) return true
  if (/\b(tiles?|slabs?|planks?)\s*(?:size|sized|of|are|is|measuring|in)?\s*:?\s*$/i.test(f.before)) return true
  if (f.unit === null) return false
  /* No word either way: nothing under about 4 ft a side is a room. */
  return Math.max(metres(f.a, f.unit), metres(f.b, f.unit)) < 1.25
}

/**
  The room to draw. `category` is the showroom category when there is one
  (a 360° knows it); the brief's own words are tried first.
*/
/*
  THE CEILING HEIGHT said in words: "with height of 8 ft", "8 ft high",
  "ceiling height 2.7 m", "8 feet ceiling". Only "10 x 18 x 8 ft" was read
  before, and a bathroom asked at 8 ft was drawn at the usual 2.7 m (Nov 2026).
*/
const HEIGHT_RE = /\b(?:(?:ceiling\s+)?height|ceiling)\s*(?:of|is|=|:|at)?\s*(\d+(?:\.\d+)?)\s*(ft|feet|foot|'|m|metres?|meters?)(?![a-z])|\b(\d+(?:\.\d+)?)\s*(ft|feet|foot|'|m|metres?|meters?)\s*(?:high|tall|height|ceiling)\b/i
export function heightFromBrief(text: string): number | null {
  const m = HEIGHT_RE.exec(text ?? '')
  if (!m) return null
  const v = Number(m[1] ?? m[3]), u = (m[2] ?? m[4] ?? '').toLowerCase()
  const h = /^(ft|feet|foot|')$/.test(u) ? v * FT : v
  return h >= 2.1 && h <= 6 ? h : null
}

export function roomFromBrief(description: string, category = ''): RoomSpec {
  const text = `${description ?? ''}`
  const kind = ROOM_WORDS.find(([re]) => re.test(text))?.[1] ?? ROOM_WORDS.find(([re]) => re.test(category))?.[1] ?? 'default'
  const said = heightFromBrief(text)
  const usual = said ? { ...TYPICAL_ROOMS[kind]!, heightM: said } : TYPICAL_ROOMS[kind]!

  for (const f of dimensions(text)) {
    if (isTile(f)) continue
    /* Bare numbers count only beside a room word, and are feet. */
    let unit = f.unit
    if (!unit) {
      if (!(ROOM_WORD.test(f.after) || ROOM_WORD.test(f.before)) || Math.max(f.a, f.b) > 60) continue
      unit = 'ft'
    }
    const w = metres(f.a, unit)
    const d = metres(f.b, unit)
    if (w < 1.2 || d < 1.2 || w > 30 || d > 30) continue
    const h = f.c ? metres(f.c, unit) : usual.heightM
    const label = `${tidy(f.a)} × ${tidy(f.b)} ${unit === 'ft' ? 'ft' : unit}`
    return {
      widthM: round2(clamp(w, 1.5, 15)), depthM: round2(clamp(d, 1.5, 15)),
      heightM: round2(clamp(h >= 2.1 && h <= 6 ? h : usual.heightM, 2.2, 4.5)),
      stated: true, label,
    }
  }

  /* "120 sq ft": a square room of that area. */
  const area = AREA.exec(text)
  if (area) {
    const feet = /ft|feet|foot/i.test(area[0])
    const side = Math.sqrt(Number(area[1]) * (feet ? FT * FT : 1))
    if (side >= 1.2 && side <= 30) {
      const s = round2(clamp(side, 1.5, 15))
      return { widthM: s, depthM: s, heightM: usual.heightM, stated: true, label: `${tidy(Number(area[1]))} ${feet ? 'sq ft' : 'm²'}` }
    }
  }

  return { ...usual, stated: false, label: `${tidy(usual.widthM)} × ${tidy(usual.depthM)} m` }
}

/**
  A tile size said in the brief, in mm ("305x305"), and which surface it was
  said of: 'Walls' when the words beside it say wall, otherwise 'Floor'.
*/
export function tileSizeFromBrief(description: string): { surface: 'Floor' | 'Walls'; size: string } | null {
  for (const f of dimensions(description ?? '')) {
    if (!f.unit || !isTile(f)) continue
    /* A size in mm with no tile word beside it is still a tile; one in feet needs the word. */
    const near = `${f.before} ${f.after}`
    if ((f.unit === 'ft' || f.unit === 'm') && !TILE_WORD.test(near)) continue
    const w = Math.round(metres(f.a, f.unit) * 1000)
    const h = Math.round(metres(f.b, f.unit) * 1000)
    if (w < 20 || h < 20 || w > 3600 || h > 3600) continue
    return { surface: /\bwalls?\b/i.test(f.before.slice(-18) + f.after.slice(0, 18)) && !/\bfloor/i.test(near) ? 'Walls' : 'Floor', size: `${w}x${h}` }
  }
  return null
}

/* 3.05 → "10", 4.33 → "4.3", 0.5 → "½"-free plain "0.5". */
const countWord = (v: number) => {
  const r = Math.round(v * 10) / 10
  return Math.abs(r - Math.round(r)) < 0.05 ? String(Math.round(r)) : r.toFixed(1)
}

export interface FloorCount {
  across: number
  deep: number
  /** Whole tiles in the room, cut ones counted as whole: what would be ordered. */
  total: number
  /** "10 across × 10 deep". */
  label: string
}

/** How many of a tile the room's floor holds: width across, tile height into the room. */
export function floorCount(room: RoomSpec, size: string): FloorCount | null {
  const s = sizeOf(size)
  if (!s) return null
  /* A hair under a whole number is a whole number: 3.048 m ÷ 304.8 mm is 10. */
  const n = (span: number, tile: number) => { const v = (span * 1000) / tile; return Math.abs(v - Math.round(v)) < 0.02 ? Math.round(v) : v }
  const across = n(room.widthM, s[0])
  const deep = n(room.depthM, s[1])
  return { across, deep, total: Math.ceil(across - 1e-6) * Math.ceil(deep - 1e-6), label: `${countWord(across)} across × ${countWord(deep)} deep` }
}

/** How many courses a wall of the room holds: along `spanM`, and up to the ceiling. */
export function wallCount(spanM: number, heightM: number, size: string): string | null {
  const s = sizeOf(size)
  if (!s) return null
  return `${countWord((spanM * 1000) / s[0])} along the wall × ${countWord((heightM * 1000) / s[1])} from floor to ceiling`
}
