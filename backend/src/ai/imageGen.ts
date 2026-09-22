import sharp from 'sharp'

/*
  IMAGE GENERATION — the one place HYBRID talks to an image model.

  Used by TT Moodboards to turn a board of tiles (and, for Try IVA Custom, a
  photograph of the client's own room) into a mockup picture.

  ── WHICH PROVIDER ─────────────────────────────────────────────────────────

  Chosen in backend/.env, and nothing else in the app knows or cares:

    IMAGE_AI_PROVIDER=gemini   GEMINI_API_KEY=…   (Google — "Nano Banana")
    IMAGE_AI_PROVIDER=openai   OPENAI_API_KEY=…   (OpenAI gpt-image)
    IMAGE_AI_MODEL=…           optional; overrides the default model

  With no provider named, whichever key is present is used. With neither, the
  feature reports itself as not set up rather than failing mid-presentation.

  Both are called over plain HTTPS with no SDK: two request shapes are cheaper
  to own than two dependencies, and swapping provider is a line in .env.

  IMAGE_AI_PROVIDER=mock composes a labelled SAMPLE locally from the same
  inputs. It exists so the tests — and a demo with no key — exercise the whole
  flow; every picture it makes says so across the middle.
*/

export interface ReferenceImage {
  data: Buffer
  mime: 'image/png' | 'image/jpeg'
  /** What the image is, for the mock and for logs — the prompt names it too. */
  label: string
}

export interface GenerateRequest {
  prompt: string
  images: ReferenceImage[]
  /** Landscape unless a room photo says otherwise. */
  aspect: '16:9' | '3:2' | '4:3' | '1:1' | '3:4' | '2:3'
}

export interface Generated {
  data: Buffer
  mime: string
  provider: string
  model: string
}

type Provider = 'gemini' | 'openai' | 'mock'

const DEFAULT_MODEL: Record<Provider, string> = {
  gemini: 'gemini-2.5-flash-image',
  openai: 'gpt-image-1',
  mock: 'sample',
}

/* Read at call time, not import time, so .env edits and tests both apply. */
function settings(): { provider: Provider | null; model: string | null; key: string | null; missing: string | null } {
  const named = (process.env.IMAGE_AI_PROVIDER ?? '').trim().toLowerCase()
  const gemini = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || null
  const openai = process.env.OPENAI_API_KEY?.trim() || null

  let provider: Provider | null = null
  if (named === 'gemini' || named === 'openai' || named === 'mock') provider = named
  else if (gemini) provider = 'gemini'
  else if (openai) provider = 'openai'

  if (!provider) {
    return { provider: null, model: null, key: null, missing: 'Set GEMINI_API_KEY or OPENAI_API_KEY in backend/.env.' }
  }
  const key = provider === 'gemini' ? gemini : provider === 'openai' ? openai : 'mock'
  const missing = key ? null
    : provider === 'gemini' ? 'IMAGE_AI_PROVIDER is gemini but GEMINI_API_KEY is not set.'
    : 'IMAGE_AI_PROVIDER is openai but OPENAI_API_KEY is not set.'
  return { provider, model: process.env.IMAGE_AI_MODEL?.trim() || DEFAULT_MODEL[provider], key, missing }
}

/** What the app shows before offering "Create mockup". Never includes a key. */
export function imageAiStatus() {
  const s = settings()
  return {
    configured: Boolean(s.provider && s.key),
    provider: s.provider,
    model: s.model,
    sample: s.provider === 'mock',
    problem: s.missing,
  }
}

export class ImageAiError extends Error {
  constructor(message: string, readonly status = 502) { super(message) }
}

export async function generateImage(req: GenerateRequest): Promise<Generated> {
  const s = settings()
  if (!s.provider || !s.key) {
    throw new ImageAiError(`AI mockups are not set up yet. ${s.missing ?? ''}`.trim(), 503)
  }
  if (s.provider === 'mock') return mockImage(req)
  if (s.provider === 'gemini') return gemini(req, s.key, s.model!)
  return openai(req, s.key, s.model!)
}

/* ------------------------------------------------------------------ Gemini */

async function gemini(req: GenerateRequest, key: string, model: string): Promise<Generated> {
  const body = {
    contents: [{
      parts: [
        { text: req.prompt },
        ...req.images.map((img) => ({ inline_data: { mime_type: img.mime, data: img.data.toString('base64') } })),
      ],
    }],
    generationConfig: {
      responseModalities: ['TEXT', 'IMAGE'],
      imageConfig: { aspectRatio: req.aspect },
    },
  }
  const res = await call(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
  }, 'Gemini')

  type Part = { text?: string; inlineData?: { mimeType: string; data: string }; inline_data?: { mime_type: string; data: string } }
  const json = await res.json() as {
    candidates?: { content?: { parts?: Part[] }; finishReason?: string }[]
    promptFeedback?: { blockReason?: string }
  }
  const parts = json.candidates?.[0]?.content?.parts ?? []
  const image = parts.map((p) => p.inlineData ?? (p.inline_data && { mimeType: p.inline_data.mime_type, data: p.inline_data.data }))
    .find(Boolean)
  if (!image) {
    const why = json.promptFeedback?.blockReason ?? json.candidates?.[0]?.finishReason
    const said = parts.map((p) => p.text).filter(Boolean).join(' ').slice(0, 200)
    throw new ImageAiError(
      `The AI did not return a picture${why ? ` (${why})` : ''}.${said ? ` It said: “${said}”` : ''} Try rewording the description.`,
    )
  }
  return { data: Buffer.from(image.data, 'base64'), mime: image.mimeType, provider: 'gemini', model }
}

/* ------------------------------------------------------------------ OpenAI */

async function openai(req: GenerateRequest, key: string, model: string): Promise<Generated> {
  const size = req.aspect === '1:1' ? '1024x1024'
    : ['3:4', '2:3'].includes(req.aspect) ? '1024x1536' : '1536x1024'

  let res: Response
  if (req.images.length > 0) {
    /* The edits endpoint takes several reference images at once — the tiles,
       and the room photo first when there is one. */
    const form = new FormData()
    form.append('model', model)
    form.append('prompt', req.prompt)
    form.append('size', size)
    form.append('quality', 'high')
    req.images.forEach((img, i) => {
      const ext = img.mime === 'image/png' ? 'png' : 'jpg'
      form.append('image[]', new Blob([new Uint8Array(img.data)], { type: img.mime }), `ref-${i}.${ext}`)
    })
    res = await call('https://api.openai.com/v1/images/edits', {
      method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form,
    }, 'OpenAI')
  } else {
    res = await call('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: req.prompt, size, quality: 'high' }),
    }, 'OpenAI')
  }
  const json = await res.json() as { data?: { b64_json?: string }[] }
  const b64 = json.data?.[0]?.b64_json
  if (!b64) throw new ImageAiError('The AI did not return a picture. Try rewording the description.')
  return { data: Buffer.from(b64, 'base64'), mime: 'image/png', provider: 'openai', model }
}

/* A provider's own error message, not a stack trace — they say what is wrong. */
async function call(url: string, init: RequestInit, who: string): Promise<Response> {
  let res: Response
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(150_000) })
  } catch (err) {
    const timedOut = (err as Error).name === 'TimeoutError'
    throw new ImageAiError(timedOut
      ? `${who} took too long to answer. Try again.`
      : `Cannot reach ${who}. Check the showroom's internet connection.`, 504)
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    let message = text.slice(0, 300)
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } }
      message = parsed.error?.message ?? message
    } catch { /* not JSON */ }
    const status = res.status === 401 || res.status === 403 ? 503 : res.status === 429 ? 429 : 502
    const hint = status === 503 ? ' Check the API key in backend/.env.'
      : status === 429 ? ' The AI account is at its limit — wait a minute, or check its billing.' : ''
    throw new ImageAiError(`${who} refused the request: ${message || res.statusText}.${hint}`, status)
  }
  return res
}

/* -------------------------------------------------------------------- mock */

/*
  A SAMPLE built from the real inputs: the room photo (or a plain room) with
  the first tile repeated across the floor band and the second up a wall, and
  SAMPLE written across it. Enough to test every step after generation.
*/
async function mockImage(req: GenerateRequest): Promise<Generated> {
  const W = 1536
  const H = req.aspect === '1:1' ? 1536 : ['3:4', '2:3'].includes(req.aspect) ? 2048 : 1024
  const room = req.images.find((i) => i.label.startsWith('room'))
  const tiles = req.images.filter((i) => i.label.startsWith('tile'))

  const base = room
    ? await sharp(room.data).rotate().resize(W, H, { fit: 'cover' }).toBuffer()
    : await sharp({ create: { width: W, height: H, channels: 3, background: '#d9d3c8' } }).png().toBuffer()

  const band = async (tile: ReferenceImage | undefined, w: number, h: number) => {
    if (!tile) return null
    const swatch = await sharp(tile.data).resize(160, 160, { fit: 'cover' }).png().toBuffer()
    return sharp({ create: { width: w, height: h, channels: 3, background: '#ffffff' } })
      .composite([{ input: swatch, tile: true, gravity: 'northwest' }]).png().toBuffer()
  }
  const floorH = Math.round(H * 0.34)
  const layers: sharp.OverlayOptions[] = []
  const floor = await band(tiles[0], W, floorH)
  if (floor) layers.push({ input: floor, top: H - floorH, left: 0 })
  const wall = await band(tiles[1], Math.round(W * 0.28), H - floorH)
  if (wall) layers.push({ input: wall, top: 0, left: W - Math.round(W * 0.28) })

  const label = Buffer.from(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <rect x="${W / 2 - 420}" y="${H / 2 - 70}" width="840" height="140" rx="20" fill="rgba(20,16,12,.72)"/>
    <text x="50%" y="${H / 2 - 6}" text-anchor="middle" font-family="Arial, sans-serif" font-size="54" font-weight="700" fill="#E8B94A">SAMPLE PREVIEW</text>
    <text x="50%" y="${H / 2 + 44}" text-anchor="middle" font-family="Arial, sans-serif" font-size="26" fill="#F0EDE8">AI is not connected — this was composed locally</text>
  </svg>`)
  layers.push({ input: label, top: 0, left: 0 })

  const data = await sharp(base).composite(layers).jpeg({ quality: 88 }).toBuffer()
  return { data, mime: 'image/jpeg', provider: 'mock', model: 'sample' }
}
