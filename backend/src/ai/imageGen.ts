import sharp, { type OverlayOptions } from 'sharp'
import { recordGeneration } from '../repo/generations.js'
import { ImageSizeError, SIZE_ORDER, isNative, picturePriceUsd, priceOf, requestedImageSize } from './imageConfig.js'

/*
  IMAGE GENERATION — the one place Tile Theory talks to an image model.

  Used by TT Moodboards to turn a board of tiles — and, when Free Style is
  given one, a photograph of the client's own room — into a mockup picture.

  ── WHICH PROVIDER ─────────────────────────────────────────────────────────

  Chosen in backend/.env, and nothing else in the app knows or cares:

    IMAGE_AI_PROVIDER=gemini   GEMINI_API_KEY=…   (Google — Nano Banana 2, the default)
    IMAGE_AI_SIZE=…            Gemini only; 1K (default) | 2K | 4K — price rises with size
    IMAGE_AI_THINKING=…        Gemini only; unset (default) | minimal | high (billed)
    IMAGE_AI_PROVIDER=openai   OPENAI_API_KEY=…   (OpenAI gpt-image)
    IMAGE_AI_MODEL=…           optional; overrides the default model
    IMAGE_AI_QUALITY=…         optional; low | medium | high | xhigh | max
    IMAGE_AI_TIMEOUT_MS=…      optional; the whole budget for one picture,
                               every retry and fallback included

  With no provider named, whichever key is present is used. With neither, the
  feature reports itself as not set up rather than failing mid-presentation.

  ── WHY THE PICTURE COMES BACK RIGHT ───────────────────────────────────────

  This is not ordinary image generation. The ROOM may be invented; the TILES
  may not. A showroom quotes from these pictures, so a tile the model has
  quietly prettified is worse than no picture at all. What protects that lives
  in three places, and all three matter:

    the reference  ai/mockups.ts sends each tile's seamless TEXTURE at full
                   resolution where there is one — what a laid floor really
                   looks like — rather than a 640px catalogue thumbnail.
    the brief      ai/mockups.ts names every tile, its surface, and how big it
                   reads in a real room, and forbids substitution outright.
    the request    see the OpenAI section below: input_fidelity, the order the
                   references are sent in, and a size that matches the room.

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
  /** True when the app drew this face because the tile has no photograph. */
  drawn?: boolean
  /** True when the tile's photograph shows it already laid (its own joints and shapes). */
  laid?: boolean
  /** For ONE tile whose face is printed with a lattice of shapes: how many across and down. */
  motif?: { nx: number; ny: number }
  /** For a mosaic sold as a sheet: the size of one piece on it, in mm. */
  piece?: { w: number; h: number }
  /** One tile as laid, width across × height up, in mm. */
  as?: { w: number; h: number }
}

export interface GenerateRequest {
  prompt: string
  /*
    Standing rules for every picture of this kind (ai/tileRules.ts): sent as
    Gemini's system instruction, and put in front of the prompt for a provider
    that has none. Kept apart from `prompt` so the brief stays short.
  */
  system?: string
  images: ReferenceImage[]
  /** Landscape unless a room photo says otherwise. 2:1 is a 360° panorama. */
  aspect: '2:1' | '16:9' | '3:2' | '4:3' | '1:1' | '3:4' | '2:3'
  /*
    Per-request overrides of IMAGE_AI_MEGAPIXELS and IMAGE_AI_QUALITY, for a
    one-off job that needs more than a mockup does — a showroom panorama is
    looked at from inside, so it needs every pixel the model can give it.
  */
  megapixels?: number
  quality?: string
  /** The whole budget for this picture, when it needs longer than a mockup. */
  timeoutMs?: number
  /* Other paid calls this picture brings with it (the surface-mask call for compositing), in USD, for the cost cap. */
  extraCostUsd?: number
  /*
    An EDIT MASK (PNG with alpha) for the FIRST reference image: where it is
    transparent the model redraws, everywhere else it keeps the picture. Used to
    repair a panorama's wrap seam. OpenAI only; ignored elsewhere.
  */
  mask?: Buffer
}

export interface Generated {
  data: Buffer
  mime: string
  provider: string
  model: string
  /*
    Token counts as the provider reported them, when it did (OpenAI's image
    responses carry a usage block). Read for cost tracking only; nothing
    about the request depends on it.
  */
  /** Gemini only: the size actually asked for, after the cost cap (see costCap). */
  size?: string
  /** Gemini only: the size IMAGE_AI_SIZE asked for, before the cap — differs from size only when the cap stepped down, and sizeNote says why. */
  requestedSize?: string
  sizeNote?: string
  /** The picture's own pixels as returned, and whether they reach the size asked for (imageConfig.isNative). */
  outputPx?: { width: number; height: number; native: boolean }
  /** What this picture was estimated to cost before it was asked for, in USD. */
  estimatedUsd?: number
  usage?: { inputTokens?: number; inputImageTokens?: number; inputTextTokens?: number; outputTokens?: number; totalTokens?: number; thinkingTokens?: number; cachedTokens?: number; imageTokens?: number; textTokens?: number }
}

type Provider = 'gemini' | 'openai' | 'mock'

/*
  GPT IMAGE 2.5 SUNBURST, because OpenAI's own guidance is "Sunburst for
  workflows where editing precision matters most" — and copying a tile
  faithfully into a room IS an editing-precision job. Flare is the same family
  tuned for speed; it is the fallback, not the default.

  Pinning a dated snapshot (gpt-image-2.5-sunburst-2026-09-08) in
  IMAGE_AI_MODEL freezes behaviour across OpenAI's updates, which is worth
  doing once the look of the mockups has been signed off.
*/
const DEFAULT_MODEL: Record<Provider, string> = {
  /* Nano Banana 3 — prices in ai/imageConfig.ts. IMAGE_AI_MODEL overrides it. */
  gemini: 'gemini-nano-banana-3',
  openai: 'gpt-image-2.5-sunburst',
  mock: 'sample',
}

/*
  Used only when an account cannot use the default. It stays INSIDE the 2.5
  family — same sizes, same xhigh quality, no input_fidelity juggling — so a
  fallback is a slightly faster picture, never a quietly worse generation of
  model. Failing that, the error says which model to set rather than reaching
  further down on its own.
*/
const FALLBACK_MODEL = 'gpt-image-2.5-flare'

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
  constructor(
    message: string,
    readonly status = 502,
    /** Worth trying once more: a rate limit, or the provider stumbling. */
    readonly transient = false,
    /** The account cannot use this model — a different one may still work. */
    readonly modelUnavailable = false,
  ) { super(message) }
}

/*
  ONE BUDGET FOR THE WHOLE PICTURE, not one per attempt.

  A retry, a model fallback and a re-ask without a refused setting each used to
  start a fresh IMAGE_AI_TIMEOUT_MS — so one mockup could keep the provider busy
  (and billing) for several minutes after the app had stopped waiting at 180s.
  Every attempt now shares a single deadline, and nothing new is started once
  too little of it is left to finish.
*/
const budgetMs = () => Number(process.env.IMAGE_AI_TIMEOUT_MS ?? 150_000)
/* Below this, a fresh attempt could not finish a picture, so none is begun. */
const MIN_ATTEMPT_MS = 20_000

/*
  EVERY PICTURE IS COUNTED HERE — the one place every image request passes
  through (mockups, 360° views, retries, seam redraws), so one counter covers
  them all. A failed request returned nothing and is not counted; the mock
  provider is never counted. Counting must never cost a client their picture,
  so a failure to record is logged and swallowed.
*/
export async function generateImage(req: GenerateRequest): Promise<Generated> {
  const out = await requestImage(req)
  if (out.provider !== 'mock') {
    await recordGeneration({ provider: out.provider, model: out.model })
      .catch((err) => console.warn(`  usage    : generation not counted — ${(err as Error).message}`))
  }
  return out
}

async function requestImage(req: GenerateRequest): Promise<Generated> {
  const s = settings()
  if (!s.provider || !s.key) {
    throw new ImageAiError(`AI mockups are not set up yet. ${s.missing ?? ''}`.trim(), 503)
  }
  if (s.provider === 'mock') return mockImage(req)
  const deadline = Date.now() + (req.timeoutMs ?? budgetMs())
  if (s.provider === 'gemini') return withRetry(() => gemini(req, s.key!, s.model!, deadline), deadline)

  try {
    return await withRetry(() => openai(req, s.key!, s.model!, deadline), deadline)
  } catch (err) {
    /*
      An account that cannot see the newest model should still get a mockup.
      Only a refusal ABOUT THE MODEL falls back — a bad key or a content
      refusal is reported as itself, because retrying those just wastes a
      minute of a client's time.
    */
    if (!(err instanceof ImageAiError) || !err.modelUnavailable || s.model === FALLBACK_MODEL) throw err
    if (deadline - Date.now() < MIN_ATTEMPT_MS) throw err
    console.warn(`  image ai : ${s.model} is not available on this account — using ${FALLBACK_MODEL}. ` +
      `Set IMAGE_AI_MODEL in backend/.env to choose deliberately.`)
    return withRetry(() => openai(req, s.key!, FALLBACK_MODEL, deadline), deadline)
  }
}

/*
  One retry, for the failures that are about the moment rather than the
  request: a rate limit, or the provider having a bad second. A generation
  already takes most of a minute, so this is one retry and not three — past
  that, telling the salesperson beats making them wait.
*/
async function withRetry<T>(work: () => Promise<T>, deadline: number): Promise<T> {
  try {
    return await work()
  } catch (err) {
    if (!(err instanceof ImageAiError) || !err.transient) throw err
    if (deadline - Date.now() < MIN_ATTEMPT_MS + 2500) throw err
    await new Promise((r) => setTimeout(r, 2500))
    return work()
  }
}

/* ------------------------------------------------------------------ Gemini */

/*
  WHAT MAKES A NANO BANANA 2 MOCKUP ACCURATE — and what it costs.

  The brief is the same one written for gpt-image (ai/mockups.ts and
  ai/panoramaPrompt.ts): it names every tile, gives its true scale, forbids
  substitution, and refers to the pictures as "reference image 1, 2, …". What
  changes is how the references are handed over:

  1. EACH REFERENCE IS LABELLED BY NUMBER, right before its picture.
     OpenAI receives numbered file names; Gemini receives one list of parts.
     A "Reference image N — <what it is>" line before each picture is what
     ties the brief's numbers to the right tile, so the floor tile is never
     mistaken for the wall tile.

  2. PICTURES FIRST, BRIEF LAST.
     Google's guidance for several images is to give them before the
     instruction, so the instruction is read with every picture already seen.
     Reference image 1 (the tile layout or the client's room) still leads.

  3. IMAGE OUT ONLY, AT 1K.
     responseModalities ['IMAGE'] — no commentary to pay for. imageSize '1K'
     (IMAGE_AI_SIZE) is the size this is priced for; the picture is enhanced
     2x afterwards (ai/enhance.ts), exactly as the OpenAI pictures were.

  4. ASPECT FROM THE MODEL'S OWN LIST.
     Nano Banana takes a fixed set of ratios. 2:1 (a 360°) is not one, so it
     asks 16:9 — the nearest — and panorama.ts already resizes every picture
     to exact 2:1 before it is used.

  Cost at 1K (Google's price list, paid tier, Nov 2026): about $0.067 for the
  picture, plus well under a cent for the references and brief going in —
  roughly $0.07 a mockup. IMAGE_AI_THINKING=high lets the model reason longer
  about a difficult pattern; its thinking is billed, so it is off by default
  to keep inside that figure.
*/

/* The ratios Nano Banana accepts; anything else is mapped to the nearest. */
const GEMINI_ASPECT: Record<GenerateRequest['aspect'], string> = {
  '2:1': '16:9', '16:9': '16:9', '3:2': '3:2', '4:3': '4:3', '1:1': '1:1', '3:4': '3:4', '2:3': '2:3',
}
/* Up to 14 reference images per request. */
const GEMINI_MAX_REFS = 14

/*
  THINKING. Off unless IMAGE_AI_THINKING names a level: the tile layout already
  settles the grid and the scale, so the model has little left to reason about,
  and thinking is billed and adds seconds to every picture. 'off' / 'none' /
  'default' all mean "do not send it".
*/
const thinkingLevel = () => {
  const t = process.env.IMAGE_AI_THINKING?.trim().toLowerCase()
  return !t || /^(off|none|default|0|false|no)$/.test(t) ? null : t
}

/*
  THE COST CAP — no picture is asked for that would cost more than
  IMAGE_AI_MAX_COST_USD (default $0.10, the owner's limit, Nov 2026).

  The price is estimated BEFORE the request from Google's published rates
  FOR THE MODEL IN USE (ai/imageConfig.ts): a fixed price per output picture
  by size, plus the inputs (~1,100 tokens per reference picture, ~1 per 4
  characters of brief and rulebook), plus an allowance for the model's own
  thinking, plus any other paid call the picture brings (the surface masks).
  Picture prices are overridable (IMAGE_AI_PRICE_1K / _2K / _4K). When the
  size asked for (IMAGE_AI_SIZE) would break the cap, the largest size that
  fits is used instead — logged, and returned as sizeNote so the history shows
  it; if even 1K does not fit, the request is refused rather than overspent.

  Nano Banana 2 (gemini-3.1-flash-image): a 2K picture alone is ~$0.101, so
  2K cannot run under a $0.10 cap. Nano Banana 2.1 (gemini-nano-banana-2.1)
  is $0.0504 a 2K picture, and a 2K mockup estimates at ~$0.09 with its masks.
*/
/* Prices per model live in ai/imageConfig.ts (Nano Banana 2.1 is priced differently from Nano Banana 2). */
/* The model thinks by default even when not asked (seen: up to ~1,700 tokens), billed like text out. */
/* Allowance for thinking: the model thinks some even when not asked (seen ~1,000–1,900 tokens); a deliberate level other than minimal or low gets more. */
const THINKING_TOKENS = (asked: boolean) => (asked ? 4000 : 1800)
const geminiModel = () => process.env.IMAGE_AI_MODEL?.trim() || DEFAULT_MODEL.gemini

export function estimateCost(req: Pick<GenerateRequest, 'prompt' | 'system' | 'images' | 'extraCostUsd'>, size: string, thinking = false, model = geminiModel()): number {
  const p = priceOf(model)
  const inTokens = req.images.length * 1100 + Math.ceil(((req.prompt?.length ?? 0) + (req.system?.length ?? 0)) / 4)
  return picturePriceUsd(model, size) + (inTokens * p.inputPerM) / 1e6 + (THINKING_TOKENS(thinking) * p.textOutPerM) / 1e6 + (req.extraCostUsd ?? 0)
}

export const maxCostUsd = () => {
  const v = Number(process.env.IMAGE_AI_MAX_COST_USD)
  return Number.isFinite(v) && v > 0 ? v : 0.10
}

function costCap(req: GenerateRequest, wanted: string, thinking: boolean, model: string): { size: string; estimate: number; note?: string } {
  const cap = maxCostUsd()
  const order: readonly string[] = SIZE_ORDER
  const from = Math.max(0, order.indexOf(wanted))
  for (const size of order.slice(from)) {
    const estimate = estimateCost(req, size, thinking, model)
    if (estimate <= cap) {
      /* Never quiet: a step down is logged AND returned, so the history and any test report show the size asked for and the size used. */
      const note = size !== wanted ? `IMAGE_AI_SIZE=${wanted} would cost ~${estimateCost(req, wanted, thinking, model).toFixed(3)}, over the ${cap.toFixed(2)} cap — generated at ${size} (~${estimate.toFixed(3)})` : undefined
      if (note) console.warn(`  cost     : ${note}.`)
      return { size, estimate, note }
    }
  }
  const least = estimateCost(req, '1K', thinking, model)
  throw new ImageAiError(`This picture would cost about $${least.toFixed(3)}, over the $${cap.toFixed(2)} limit per image. Use fewer tiles, or raise IMAGE_AI_MAX_COST_USD.`, 400)
}

/* A model that refuses a system instruction is asked again with the rules in front of the brief. */
const NO_SYSTEM = new Set<string>()
/* A model that refuses IMAGE_AI_THINKING's level: asked once more without it, and not sent it again. */
const NO_THINKING = new Set<string>()

async function gemini(req: GenerateRequest, key: string, model: string, deadline: number): Promise<Generated> {
  if (req.images.length > GEMINI_MAX_REFS) {
    throw new ImageAiError(`Nano Banana takes at most ${GEMINI_MAX_REFS} reference pictures; this mockup has ${req.images.length}. Use fewer tiles on the board.`, 400)
  }
  /* A model that refused the thinking level asked for is asked again without one (see below). */
  const thinking = NO_THINKING.has(model) ? null : thinkingLevel()
  let wanted: string
  try { wanted = requestedImageSize(model) } catch (err) { if (err instanceof ImageSizeError) throw new ImageAiError(err.message, 400); throw err }
  const { size, estimate, note } = costCap(req, wanted, Boolean(thinking) && !/^(minimal|low)$/.test(thinking ?? ""), model)
  const asSystem = Boolean(req.system) && !NO_SYSTEM.has(model)
  const prompt = req.system && !asSystem ? `${req.system}\n\n---\n\n${req.prompt}` : req.prompt
  const body = {
    ...(asSystem ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
    contents: [{
      role: 'user',
      parts: [
        ...req.images.flatMap((img, i) => [
          { text: `Reference image ${i + 1} — ${img.label}:` },
          { inline_data: { mime_type: img.mime, data: img.data.toString('base64') } },
        ]),
        { text: prompt },
      ],
    }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: GEMINI_ASPECT[req.aspect], imageSize: size },
      ...(thinking ? { thinkingConfig: { thinkingLevel: thinking } } : {}),
    },
  }
  let res: Response
  try {
    res = await call(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
    }, 'Gemini', deadline)
  } catch (err) {
    if (asSystem && err instanceof ImageAiError && err.status === 400 && /system/i.test(err.message) && deadline - Date.now() > MIN_ATTEMPT_MS) {
      console.warn(`  image ai : ${model} does not take a system instruction — sending the rulebook in the prompt.`)
      NO_SYSTEM.add(model)
      return gemini(req, key, model, deadline)
    }
    if (thinking && err instanceof ImageAiError && err.status === 400 && /think/i.test(err.message) && deadline - Date.now() > MIN_ATTEMPT_MS) {
      console.warn(`  image ai : ${model} refused thinkingLevel "${thinking}" — asking without it (its own default).`)
      NO_THINKING.add(model)
      return gemini(req, key, model, deadline)
    }
    throw err
  }

  type Part = { text?: string; thought?: boolean; inlineData?: { mimeType: string; data: string }; inline_data?: { mime_type: string; data: string } }
  const json = await res.json() as {
    candidates?: { content?: { parts?: Part[] }; finishReason?: string }[]
    promptFeedback?: { blockReason?: string }
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; totalTokenCount?: number; cachedContentTokenCount?: number; candidatesTokensDetails?: { modality?: string; tokenCount?: number }[] }
  }
  const u = json.usageMetadata
  /* The output split by modality, when Gemini reports it: IMAGE tokens are the picture, TEXT anything else it wrote. */
  const byModality = (m: string) => u?.candidatesTokensDetails?.filter((d) => d.modality === m).reduce((a, d) => a + (d.tokenCount ?? 0), 0)
  const usage = u ? {
    inputTokens: u.promptTokenCount, outputTokens: u.candidatesTokenCount, thinkingTokens: u.thoughtsTokenCount,
    totalTokens: u.totalTokenCount, cachedTokens: u.cachedContentTokenCount,
    ...(u.candidatesTokensDetails ? { imageTokens: byModality('IMAGE'), textTokens: byModality('TEXT') } : {}),
  } : undefined
  const parts = json.candidates?.[0]?.content?.parts ?? []
  const image = parts.map((p) => p.inlineData ?? (p.inline_data && { mimeType: p.inline_data.mime_type, data: p.inline_data.data }))
    .find(Boolean)
  if (!image) {
    const why = json.promptFeedback?.blockReason ?? json.candidates?.[0]?.finishReason
    const said = parts.filter((p) => !p.thought).map((p) => p.text).filter(Boolean).join(' ').slice(0, 200)
    /*
      NO_IMAGE (or no reason at all) is Gemini skipping the picture this once:
      the same request usually draws on a second try, so it is worth one retry.
      A safety block or a refusal it explains is not, and is reported as is.
    */
    const transient = !json.promptFeedback?.blockReason && (!why || why === 'NO_IMAGE' || why === 'STOP') && !said
    throw new ImageAiError(
      `The AI did not return a picture${why ? ` (${why})` : ''}.${said ? ` It said: “${said}”` : ''} Try rewording the description.`,
      502, transient,
    )
  }
  const data = Buffer.from(image.data, 'base64')
  /* The pixels that came back, checked against the size asked for: a smaller picture is reported as such, never as 2K. */
  const meta = await sharp(data).metadata().catch(() => null)
  const outputPx = meta?.width && meta.height ? { width: meta.width, height: meta.height, native: isNative(size, meta.width, meta.height) } : undefined
  if (outputPx && !outputPx.native) console.warn(`  image ai : asked ${size}, got ${outputPx.width}×${outputPx.height} — smaller than a native ${size} picture.`)
  return { data, mime: image.mimeType, provider: 'gemini', model, usage, size, requestedSize: wanted, ...(note ? { sizeNote: note } : {}), outputPx, estimatedUsd: estimate }
}

/* ------------------------------------------------------------------ OpenAI */

/*
  WHAT MAKES AN OPENAI MOCKUP ACCURATE.

  The job is unusual: the picture must invent a room but must NOT invent the
  tiles in it. Four things carry almost all of that.

  1. A MODEL THAT KEEPS ITS REFERENCES.
     The 2.x family takes reference images at high fidelity natively, and the
     docs say to OMIT input_fidelity there. On the 1.x models it is the switch
     that stops a reference being treated as mere inspiration, so it is sent
     — set to 'high' — only to them (see sendsInputFidelity).

  2. THE FLOOR TILE GOES FIRST.
     OpenAI's own guidance is that the first image in the list keeps the finest
     detail. Board order already puts the floor first, which is also the
     largest surface in almost every interior — so the tile a client stares at
     longest is the one rendered most faithfully. When Free Style is given a
     photo of the client's room, that photo takes first place instead, because
     then the room itself is what must survive unchanged.

  3. quality.
     'xhigh' on the 2.5 family by default — 'max' exists and costs more; the
     1.x models stop at 'high'. This is where a large-format slab's veining
     either survives or turns to mush.

  4. SIZE THAT MATCHES THE ROOM, AT A RESOLUTION WORTH QUOTING FROM.
     The 2.x models take any WIDTHxHEIGHT divisible by 16, so the output is
     the room photo's real shape rather than a crop of it. The default budget
     is ~2.4 megapixels (2048×1152 at 16:9) — half again OpenAI's 1536×1024,
     which is the difference between seeing grout lines and guessing at them.
     IMAGE_AI_MEGAPIXELS trades that against cost. The 1.x models only take
     three fixed sizes and get the nearest.
*/

const OPENAI_STANDARD_SIZES: Record<GenerateRequest['aspect'], string> = {
  '2:1': '1536x1024',
  '16:9': '1536x1024',
  '3:2': '1536x1024',
  '4:3': '1536x1024',
  '1:1': '1024x1024',
  '3:4': '1024x1536',
  '2:3': '1024x1536',
}

const ASPECT_RATIO: Record<GenerateRequest['aspect'], number> = {
  '2:1': 2,
  '16:9': 16 / 9, '3:2': 3 / 2, '4:3': 4 / 3, '1:1': 1, '3:4': 3 / 4, '2:3': 2 / 3,
}

/* gpt-image-2 and later take any size divisible by 16; 1.x takes three. */
const takesAnySize = (model: string) => /^gpt-image-(2|[3-9])/.test(model)
const isGptImage = (model: string) => model.startsWith('gpt-image')
const supportsXhigh = (model: string) => /^gpt-image-2[.]5/.test(model)
/* 1 and 1.5 only. 1-mini accepts nothing but 'low', which is no use here, and
   the 2.x docs say to leave it off. */
const sendsInputFidelity = (model: string) => /^gpt-image-1(\.5)?(-\d{4}|$)/.test(model)

/*
  The 2.x size rules, from the API reference: both sides multiples of 16,
  aspect between 1:3 and 3:1, no edge over 3840, and between 655,360 and
  8,294,400 pixels in all. Anything above 2560×1440 is marked experimental, so
  the default stays under it and only a deliberate IMAGE_AI_MEGAPIXELS goes
  further.
*/
const MIN_PX = 655_360
const MAX_PX = 8_294_400
const MAX_EDGE = 3840
const DEFAULT_MP = 2.36

function pixelBudget(override?: number): number {
  const asked = override ?? Number(process.env.IMAGE_AI_MEGAPIXELS)
  const mp = Number.isFinite(asked) && asked > 0 ? asked : DEFAULT_MP
  return Math.min(MAX_PX, Math.max(MIN_PX, mp * 1_000_000))
}

function openaiSize(model: string, aspect: GenerateRequest['aspect'], megapixels?: number): string {
  if (!takesAnySize(model)) return OPENAI_STANDARD_SIZES[aspect]
  const ratio = Math.min(3, Math.max(1 / 3, ASPECT_RATIO[aspect]))
  const area = pixelBudget(megapixels)
  /* Round DOWN to 16 so rounding can never push a size past a limit… */
  const down16 = (v: number) => Math.max(16, Math.floor(v / 16) * 16)
  let w = down16(Math.min(MAX_EDGE, Math.sqrt(area * ratio)))
  let h = down16(Math.min(MAX_EDGE, Math.sqrt(area / ratio)))
  /* …and then back up if that left it under the minimum. */
  while (w * h < MIN_PX) { if (w <= h) w += 16; else h += 16 }
  return `${w}x${h}`
}

function openaiQuality(model: string): string {
  const named = process.env.IMAGE_AI_QUALITY?.trim().toLowerCase()
  if (named) return named
  return supportsXhigh(model) ? 'xhigh' : 'high'
}

/*
  Settings that IMPROVE a picture but are not required to get one. OpenAI adds
  and retires these per model family, and a model that has never heard of one
  answers 400 rather than ignoring it — so if a tuning parameter is refused by
  name it is dropped and the request goes again without it. A slightly plainer
  mockup beats no mockup, and the log says which one was dropped.
*/
const TUNING = ['input_fidelity', 'moderation', 'output_compression', 'output_format', 'quality'] as const

async function openai(
  req: GenerateRequest, key: string, model: string, deadline: number, drop: readonly string[] = [],
): Promise<Generated> {
  const size = openaiSize(model, req.aspect, req.megapixels)
  const gpt = isGptImage(model)

  /* gpt-image has no system role: the rulebook goes in front of the brief. */
  const prompt = req.system ? `${req.system}\n\n---\n\n${req.prompt}` : req.prompt
  const options: Record<string, string> = {
    model, prompt, size, quality: req.quality ?? openaiQuality(model), n: '1',
  }
  if (gpt) {
    /* An empty room is not a moderation risk, and a false positive mid-demo is. */
    options.moderation = 'low'
    /* Lossless WebP: a fraction of PNG's bytes over the wire, and the picture
       is re-encoded on the way into storage anyway. */
    options.output_format = 'webp'
    options.output_compression = '100'
  }

  /* On the 1.x models this is what keeps the tiles' real texture instead of a
     likeness. The 2.x models do that natively and are told to omit it. */
  if (sendsInputFidelity(model) && req.images.length > 0) options.input_fidelity = 'high'
  for (const k of drop) delete options[k]

  let res: Response
  try {
  if (req.images.length > 0) {
    /* Multipart, because this one carries the reference files. */
    const form = new FormData()
    for (const [k, v] of Object.entries(options)) form.append(k, v)
    req.images.forEach((img, i) => {
      const ext = img.mime === 'image/png' ? 'png' : 'jpg'
      /* Named after what it is: the file name is one more hint about which
         reference the prompt's "reference image 2" is talking about. */
      const name = `${String(i + 1).padStart(2, '0')}-${slug(img.label)}.${ext}`
      form.append('image[]', new Blob([new Uint8Array(img.data)], { type: img.mime }), name)
    })
    if (req.mask) form.append('mask', new Blob([new Uint8Array(req.mask)], { type: 'image/png' }), 'mask.png')
    res = await call('https://api.openai.com/v1/images/edits', {
      method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form,
    }, 'OpenAI', deadline)
  } else {
    /* No references to send, so this endpoint takes JSON and refuses a form. */
    res = await call('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      /* The form above sends every field as text, which is what multipart is;
         JSON is typed, and the API refuses a compression level sent as "100". */
      body: JSON.stringify({
        ...options, n: 1,
        ...(options.output_compression ? { output_compression: Number(options.output_compression) } : {}),
      }),
    }, 'OpenAI', deadline)
  }
  } catch (err) {
    const refused = err instanceof ImageAiError && err.status === 400
      ? TUNING.find((k) => !drop.includes(k) && k in options && err.message.includes(k))
      : undefined
    if (!refused || deadline - Date.now() < MIN_ATTEMPT_MS) throw err
    console.warn(`  image ai : ${model} does not accept ${refused} — retrying without it.`)
    return openai(req, key, model, deadline, [...drop, refused])
  }

  const json = await res.json() as {
    data?: { b64_json?: string; url?: string }[]
    usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number; input_tokens_details?: { image_tokens?: number; text_tokens?: number } }
  }
  const usage = json.usage ? {
    inputTokens: json.usage.input_tokens,
    inputImageTokens: json.usage.input_tokens_details?.image_tokens,
    inputTextTokens: json.usage.input_tokens_details?.text_tokens,
    outputTokens: json.usage.output_tokens,
    totalTokens: json.usage.total_tokens,
  } : undefined
  const first = json.data?.[0]
  if (first?.b64_json) {
    const mime = options.output_format === 'webp' ? 'image/webp' : 'image/png'
    return { data: Buffer.from(first.b64_json, 'base64'), mime, provider: 'openai', model, usage }
  }
  /* The older DALL·E models answer with a link rather than the bytes. */
  if (first?.url) {
    const img = await call(first.url, { method: 'GET' }, 'OpenAI', deadline)
    return { data: Buffer.from(await img.arrayBuffer()), mime: 'image/png', provider: 'openai', model }
  }
  throw new ImageAiError('The AI did not return a picture. Try rewording the description.')
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'ref'

/*
  A provider's own error message, not a stack trace — they say what is wrong
  better than we can guess, and a salesperson reading it mid-demo needs the
  actual reason.

  The failure is also CLASSIFIED, because the three kinds want three different
  answers: a rate limit is worth one more try, a model this account cannot see
  is worth trying a different model, and a bad key is worth neither.
*/
async function call(url: string, init: RequestInit, who: string, deadline: number): Promise<Response> {
  /* Whatever is left of the picture's one budget — never a fresh allowance. */
  const timeout = Math.max(1, deadline - Date.now())
  let res: Response
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) })
  } catch (err) {
    const timedOut = (err as Error).name === 'TimeoutError'
    /* A timeout is NOT retried: the app stops waiting at 180s, so a second
       150s attempt would be paid for and never seen. A dropped connection is
       quick to fail and worth one more go. */
    throw new ImageAiError(timedOut
      ? `${who} took too long to answer. Try again.`
      : `Cannot reach ${who}. Check the showroom's internet connection.`, 504, !timedOut)
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    let message = text.slice(0, 300)
    let code = ''
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string; code?: string; param?: string } }
      message = parsed.error?.message ?? message
      code = `${parsed.error?.code ?? ''} ${parsed.error?.param ?? ''}`.trim()
    } catch { /* not JSON */ }

    const badKey = res.status === 401 || res.status === 403
    /*
      OUT OF CREDIT is not a rate limit, though OpenAI answers both with 429.
      Waiting does not fix an empty account, so it is not retried, and the
      message says what does fix it.
    */
    const noCredit = /insufficient_quota|billing_hard_limit|billing_not_active|exceeded your current quota/i
      .test(`${code} ${message}`)
    const rateLimited = res.status === 429 && !noCredit
    const providerFault = res.status >= 500
    /*
      "model_not_found" covers an account without access; a 400 naming the
      model parameter covers a model that exists but rejects how we are asking
      for it. Either way another model is worth a go.
    */
    const aboutModel = !badKey && !noCredit && (
      /model_not_found|does not exist|do not have access|not supported|unsupported/i.test(message)
      || /model/i.test(code)
    )

    const status = badKey || noCredit ? 503 : rateLimited ? 429 : providerFault ? 502 : res.status === 400 ? 400 : 502
    const hint = badKey ? ' Check the API key in backend/.env.'
      : noCredit ? ' The AI account has no credit left — add credit to its billing, then try again.'
      : rateLimited ? ' The AI account is at its limit — wait a minute, or check its billing.'
      : aboutModel ? ' Set IMAGE_AI_MODEL in backend/.env to a model this account can use.'
      : ''
    throw new ImageAiError(
      `${who} refused the request: ${message || res.statusText}.${hint}`,
      status,
      rateLimited || providerFault,
      aboutModel,
    )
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
  /* A 360° panorama is exactly 2:1, so the sample is too. */
  const W = req.aspect === '2:1' ? 2048 : 1536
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
  const layers: OverlayOptions[] = []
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
