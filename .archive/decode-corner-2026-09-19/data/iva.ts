/*
  IVA — the visual assistant inside DECO COVER (spec §18, diagram §11).

  HONEST STATUS: no image-generation provider is connected to this build. What
  follows composes the described room locally, from the description and the
  chosen product, and the UI says so plainly. That is a deliberate choice over
  two worse options: shipping a dead button, or implying an AI render that isn't
  happening. The spec is explicit that IVA output is a mood-setting impression
  and must never be presented as an accurate render (spec §18) — that holds for a
  local composition just as it would for a generated one.

  THE SEAM: `generateScene()` is the single call site. When a provider is chosen,
  it becomes an async request returning an image URL, and `IvaScene` renders that
  image instead of the composed one. Everything around it — the description box,
  speech input, the regenerate loop, save-to-board, share, the PDF disclaimer —
  is already built against that shape and does not change.
*/

export type SceneRoom = 'lobby' | 'kitchen' | 'living' | 'bedroom' | 'restaurant' | 'office' | 'retail'
export type SceneLight = 'warm' | 'cool' | 'bright' | 'dim'
export type SceneTarget = 'floor' | 'wall'

export interface SceneSpec {
  room: SceneRoom
  light: SceneLight
  target: SceneTarget
  /** The words that drove each decision, shown back to the owner as chips. */
  reasons: { room: string; light: string; target: string }
  seed: number
}

const ROOM_WORDS: [SceneRoom, string[]][] = [
  ['lobby', ['lobby', 'reception', 'foyer', 'hotel', 'entrance', 'atrium']],
  ['kitchen', ['kitchen', 'island', 'splashback', 'worktop', 'pantry']],
  ['restaurant', ['restaurant', 'cafe', 'café', 'bar', 'dining room', 'bistro', 'hospitality']],
  ['office', ['office', 'workspace', 'meeting', 'boardroom', 'commercial', 'desk']],
  ['retail', ['retail', 'shop', 'store', 'showroom', 'boutique']],
  ['bedroom', ['bedroom', 'bed', 'suite', 'headboard']],
  ['living', ['living', 'lounge', 'sitting', 'family room', 'apartment', 'home']],
]

const LIGHT_WORDS: [SceneLight, string[]][] = [
  ['warm', ['warm', 'cosy', 'cozy', 'evening', 'sunset', 'amber', 'golden', 'soft light']],
  ['cool', ['cool', 'grey', 'gray', 'nordic', 'clinical', 'blue', 'morning']],
  ['dim', ['dim', 'moody', 'dark', 'intimate', 'low light', 'dramatic', 'night']],
  ['bright', ['bright', 'daylight', 'sunlit', 'airy', 'light-filled', 'white', 'sunny']],
]

const WALL_WORDS = ['wall', 'feature wall', 'splashback', 'backdrop', 'behind', 'cladding', 'vertical']
const FLOOR_WORDS = ['floor', 'flooring', 'ground', 'underfoot', 'tiled floor']

/** Interpret a spoken or typed description. Everything is shown back as an
    editable chip, so the owner corrects the app rather than retyping (spec §8). */
export function interpret(description: string): SceneSpec {
  const text = description.toLowerCase()

  const room = matchFirst(ROOM_WORDS, text)
  const light = matchFirst(LIGHT_WORDS, text)

  const wallHit = WALL_WORDS.find((w) => text.includes(w))
  const floorHit = FLOOR_WORDS.find((w) => text.includes(w))
  const target: SceneTarget = wallHit && !floorHit ? 'wall' : 'floor'

  return {
    room: room?.[0] ?? 'living',
    light: light?.[0] ?? 'bright',
    target,
    reasons: {
      room: room?.[1] ?? 'default',
      light: light?.[1] ?? 'default',
      target: wallHit ?? floorHit ?? 'default',
    },
    seed: hash(description || 'hybrid'),
  }
}

function matchFirst<T>(table: [T, string[]][], text: string): [T, string] | null {
  for (const [key, words] of table) {
    const hit = words.find((w) => text.includes(w))
    if (hit) return [key, hit]
  }
  return null
}

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0) % 9973
}

export interface SceneResult {
  spec: SceneSpec
  /** Where the picture came from — the UI must never blur this line. */
  source: 'composed-locally' | 'generated'
  imageUrl?: string
}

/*
  The single call site. Today it interprets and composes locally; swap the body
  for a provider request and return `{ source: 'generated', imageUrl }`.
*/
export async function generateScene(description: string, _productId: string): Promise<SceneResult> {
  const spec = interpret(description)
  // A beat, so regenerating reads as an action rather than a flicker.
  await new Promise((r) => setTimeout(r, 420))
  return { spec, source: 'composed-locally' }
}

export const ROOM_LABEL: Record<SceneRoom, string> = {
  lobby: 'Hotel lobby',
  kitchen: 'Kitchen',
  living: 'Living space',
  bedroom: 'Bedroom',
  restaurant: 'Restaurant',
  office: 'Office',
  retail: 'Retail space',
}

export const LIGHT_LABEL: Record<SceneLight, string> = {
  warm: 'Warm light',
  cool: 'Cool light',
  bright: 'Bright daylight',
  dim: 'Low, intimate light',
}
