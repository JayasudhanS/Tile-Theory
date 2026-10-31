import sharp from 'sharp'

/*
  STAGES 1 AND 2 OF A 360° — READING THE APPROVED PICTURE FIRST.

  A panorama is reconstructed from ONE photograph. Before anything is drawn,
  that photograph is read, so the brief and the room layout describe THIS
  room rather than a generic one:

    what is in it      room type, style, the finish on each surface, the
                       furniture and where it stands, windows and doors, the
                       light (which side, how warm), the palette;
    its geometry       a rough width, depth and ceiling height and the camera
                       height — enough to draw the 360° tile layout in a box of
                       the right proportions (ai/tileStage.ts panoRoomFrom);
    what to continue   for each unseen side, what would plausibly be there in
                       the same style.

  Two readers, and the result says which one was used:

    vision   a vision-language model over OpenAI's Responses API, asked for a
             fixed JSON schema (VISION_AI_MODEL; a fraction of a cent a room).
    local    plain pixel measures — the palette and which side is brighter —
             plus the room type's usual proportions. Used with the mock
             provider, with no key, or when the vision call fails; a 360° is
             never lost over its analysis.

  Geometry from a single picture is an ESTIMATE. It shapes a guide drawing the
  image model then finishes; nothing here claims to recover the unseen room.
*/

export const ANALYSIS_VERSION = 'room-analysis-1'

export interface RoomAnalysis {
  version: string
  source: 'vision' | 'local'
  model?: string
  /** Why the vision reader was not used, when it was not. */
  note?: string
  roomType: string
  style: string
  summary: string
  surfaces: { floor: string; walls: string; featureWall: string; ceiling: string }
  furniture: { item: string; position: string }[]
  openings: { kind: 'window' | 'door' | 'opening'; wall: 'left' | 'right' | 'back' | 'behind camera'; note: string }[]
  lighting: { direction: 'left' | 'right' | 'front' | 'behind' | 'overhead' | 'mixed'; warmth: 'warm' | 'neutral' | 'cool'; notes: string }
  geometry: { widthM: number; depthM: number; heightM: number; cameraHeightM: number; fovDeg: number }
  unseen: { left: string; right: string; behind: string; ceiling: string }
  palette: string[]
  usage?: { inputTokens?: number; outputTokens?: number }
}

/* The usual proportions of each kind of room, for the local reader. */
const TYPICAL: Record<string, { widthM: number; depthM: number; heightM: number }> = {
  bathroom: { widthM: 2.8, depthM: 3.4, heightM: 2.7 },
  kitchen: { widthM: 3.8, depthM: 4.4, heightM: 2.8 },
  bedroom: { widthM: 4.0, depthM: 4.6, heightM: 2.8 },
  living: { widthM: 5.0, depthM: 6.0, heightM: 2.9 },
  dining: { widthM: 4.0, depthM: 4.8, heightM: 2.8 },
  parking: { widthM: 6.0, depthM: 7.0, heightM: 3.0 },
  default: { widthM: 4.6, depthM: 5.4, heightM: 2.8 },
}
const typicalFor = (category: string) => {
  const c = category.toLowerCase()
  const k = Object.keys(TYPICAL).find((t) => t !== 'default' && c.includes(t))
  return TYPICAL[k ?? 'default']!
}

/* ------------------------------------------------------------ local */

const hex = (r: number, g: number, b: number) =>
  '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')

/** The picture's main colours, most common first — a coarse k-means over a thumbnail. */
export async function paletteOf(image: Buffer, k = 5): Promise<string[]> {
  const { data } = await sharp(image).removeAlpha().resize(48, 32, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true })
  const px: [number, number, number][] = []
  for (let i = 0; i < data.length; i += 3) px.push([data[i]!, data[i + 1]!, data[i + 2]!])
  let centres = Array.from({ length: k }, (_, i) => [...px[Math.floor(((i + 0.5) * px.length) / k)]!] as [number, number, number])
  let counts = new Array(k).fill(0)
  for (let iter = 0; iter < 8; iter++) {
    const sums = centres.map(() => [0, 0, 0])
    counts = new Array(k).fill(0)
    for (const p of px) {
      let best = 0, bd = Infinity
      centres.forEach((c, i) => { const d = (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2 + (c[2] - p[2]) ** 2; if (d < bd) { bd = d; best = i } })
      sums[best]![0]! += p[0]; sums[best]![1]! += p[1]; sums[best]![2]! += p[2]; counts[best]++
    }
    centres = centres.map((c, i) => (counts[i] ? [sums[i]![0]! / counts[i], sums[i]![1]! / counts[i], sums[i]![2]! / counts[i]] : c) as [number, number, number])
  }
  return centres.map((c, i) => ({ c, n: counts[i] as number })).filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n).map((x) => hex(...x.c))
}

/** Which side the light comes from, and how warm it is — from brightness by thirds. */
async function lightOf(image: Buffer): Promise<RoomAnalysis['lighting']> {
  const { data, info } = await sharp(image).removeAlpha().resize(90, 60, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true })
  const third = [0, 0, 0]
  let r = 0, b = 0
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const i = (y * info.width + x) * 3
    const lum = 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!
    third[Math.min(2, Math.floor((x / info.width) * 3))]! += lum
    r += data[i]!; b += data[i + 2]!
  }
  const [L, C, R] = third.map((v) => v / (info.height * (info.width / 3)))
  const direction = L! > R! * 1.12 ? 'left' : R! > L! * 1.12 ? 'right' : C! > Math.max(L!, R!) * 1.08 ? 'front' : 'mixed'
  const warmth = r > b * 1.12 ? 'warm' : b > r * 1.05 ? 'cool' : 'neutral'
  return { direction, warmth, notes: 'estimated from the brightness of the picture, not from a vision model' }
}

export async function localAnalysis(image: Buffer, category: string, note: string): Promise<RoomAnalysis> {
  const t = typicalFor(category)
  return {
    version: ANALYSIS_VERSION,
    source: 'local',
    note,
    roomType: category,
    style: '',
    summary: '',
    surfaces: { floor: '', walls: '', featureWall: '', ceiling: '' },
    furniture: [],
    openings: [],
    lighting: await lightOf(image),
    geometry: { ...t, cameraHeightM: 1.5, fovDeg: 76 },
    unseen: { left: '', right: '', behind: '', ceiling: '' },
    palette: await paletteOf(image),
  }
}

/* ------------------------------------------------------------ vision */

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['roomType', 'style', 'summary', 'surfaces', 'furniture', 'openings', 'lighting', 'geometry', 'unseen'],
  properties: {
    roomType: { type: 'string' },
    style: { type: 'string' },
    summary: { type: 'string' },
    surfaces: {
      type: 'object', additionalProperties: false, required: ['floor', 'walls', 'featureWall', 'ceiling'],
      properties: { floor: { type: 'string' }, walls: { type: 'string' }, featureWall: { type: 'string' }, ceiling: { type: 'string' } },
    },
    furniture: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['item', 'position'], properties: { item: { type: 'string' }, position: { type: 'string' } } },
    },
    openings: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['kind', 'wall', 'note'],
        properties: {
          kind: { type: 'string', enum: ['window', 'door', 'opening'] },
          wall: { type: 'string', enum: ['left', 'right', 'back', 'behind camera'] },
          note: { type: 'string' },
        },
      },
    },
    lighting: {
      type: 'object', additionalProperties: false, required: ['direction', 'warmth', 'notes'],
      properties: {
        direction: { type: 'string', enum: ['left', 'right', 'front', 'behind', 'overhead', 'mixed'] },
        warmth: { type: 'string', enum: ['warm', 'neutral', 'cool'] },
        notes: { type: 'string' },
      },
    },
    geometry: {
      type: 'object', additionalProperties: false, required: ['widthM', 'depthM', 'heightM', 'cameraHeightM', 'fovDeg'],
      properties: {
        widthM: { type: 'number' }, depthM: { type: 'number' }, heightM: { type: 'number' },
        cameraHeightM: { type: 'number' }, fovDeg: { type: 'number' },
      },
    },
    unseen: {
      type: 'object', additionalProperties: false, required: ['left', 'right', 'behind', 'ceiling'],
      properties: { left: { type: 'string' }, right: { type: 'string' }, behind: { type: 'string' }, ceiling: { type: 'string' } },
    },
  },
} as const

const INSTRUCTIONS = [
  'You are analysing one interior photograph so that a 360-degree panorama of the SAME room can be reconstructed from it.',
  'Describe only what is visible; for the unseen sides, suggest what would plausibly continue the same room in the same style,',
  'without inventing anything that contradicts the picture. Be concrete and brief (a short phrase per field).',
  'surfaces: the finish and pattern of each surface as seen (tile shape, colour, size impression, joint colour, sheen).',
  'furniture: each main piece and where it stands (e.g. "against the back wall, centre").',
  'openings: windows and doors and which wall they are on, as seen from the camera; "back" is the wall facing the camera.',
  'geometry: your best estimate in metres of the room width (left-right), depth (camera to the back wall plus what is',
  'plausibly behind the camera), ceiling height, the camera height, and the horizontal field of view of the photo in degrees.',
].join(' ')

function visionSettings() {
  const key = process.env.OPENAI_API_KEY?.trim() || null
  const provider = (process.env.IMAGE_AI_PROVIDER ?? '').trim().toLowerCase()
  const off = /^(0|false|no|off)$/i.test(process.env.VISION_AI?.trim() ?? '')
  const models = (process.env.VISION_AI_MODEL?.trim() || 'gpt-5-mini,gpt-4.1-mini').split(',').map((m) => m.trim()).filter(Boolean)
  return { key, mock: provider === 'mock', off, models }
}

interface ResponsesJson {
  output?: { type?: string; content?: { type?: string; text?: string }[] }[]
  output_text?: string
  usage?: { input_tokens?: number; output_tokens?: number }
  error?: { message?: string }
}

async function askVision(image: Buffer, category: string, description: string, model: string, key: string) {
  const jpeg = await sharp(image).removeAlpha().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer()
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(Number(process.env.VISION_AI_TIMEOUT_MS ?? 90_000)),
    body: JSON.stringify({
      model,
      input: [{
        role: 'user',
        content: [
          { type: 'input_text', text: `${INSTRUCTIONS}\nThe showroom filed this room as: ${category}.${description ? ` Its brief was: ${description}` : ''}` },
          { type: 'input_image', image_url: `data:image/jpeg;base64,${jpeg.toString('base64')}`, detail: 'high' },
        ],
      }],
      text: { format: { type: 'json_schema', name: 'room_analysis', schema: SCHEMA, strict: true } },
    }),
  })
  const json = await res.json().catch(() => ({})) as ResponsesJson
  if (!res.ok) throw new Error(json.error?.message ?? `HTTP ${res.status}`)
  const text = json.output_text
    ?? json.output?.flatMap((o) => o.content ?? []).find((c) => c.type === 'output_text')?.text
  if (!text) throw new Error('the vision model returned no text')
  return { parsed: JSON.parse(text) as Omit<RoomAnalysis, 'version' | 'source' | 'palette'>, usage: json.usage }
}

/** The approved picture, read. Never throws: the worst case is the local reading, with a note saying why. */
export async function analyseRoom(image: Buffer, opts: { category: string; description?: string }): Promise<RoomAnalysis> {
  const s = visionSettings()
  if (s.mock) return localAnalysis(image, opts.category, 'mock provider — the vision model is not called')
  if (s.off) return localAnalysis(image, opts.category, 'VISION_AI is off in .env')
  if (!s.key) return localAnalysis(image, opts.category, 'no OPENAI_API_KEY for the vision model')
  const problems: string[] = []
  for (const model of s.models) {
    try {
      const { parsed, usage } = await askVision(image, opts.category, opts.description ?? '', model, s.key)
      const local = await localAnalysis(image, opts.category, '')
      return {
        ...parsed,
        version: ANALYSIS_VERSION,
        source: 'vision',
        model,
        palette: local.palette,
        usage: { inputTokens: usage?.input_tokens, outputTokens: usage?.output_tokens },
      }
    } catch (err) {
      problems.push(`${model}: ${(err as Error).message.split('\n')[0]}`)
    }
  }
  console.warn(`  analysis : vision model unavailable — ${problems.join('; ')}`)
  return localAnalysis(image, opts.category, `vision model unavailable (${problems.join('; ').slice(0, 300)})`)
}
