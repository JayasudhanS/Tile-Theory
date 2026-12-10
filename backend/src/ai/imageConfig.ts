/*
  IMAGE GENERATION SETTINGS — the model's sizes and prices, in one place.

    IMAGE_AI_MODEL=…        which Gemini image model (backend/.env)
    IMAGE_AI_SIZE=1K | 2K   the size ASKED for. 1K is production; 2K is the
                            native-2K option (Nov 2026 controlled test).
                            4K is accepted where the model offers it.
    IMAGE_AI_MAX_COST_USD   the owner's per-picture ceiling (default $0.10)
    IMAGE_AI_PRICE_<size>   override one size's picture price, in USD

  The size goes to Gemini as generationConfig.imageConfig.imageSize on
  generateContent — documented values "512", "1K", "2K", "4K", upper-case K
  (Google AI Studio API reference, generate-content, Nov 2026). Asking is not
  proof: the picture that comes back is measured (isNative) and the history
  records the size asked for, the size used and the pixels returned, so a
  smaller picture is never reported as 2K.

  PRICES are Google's published Standard paid-tier list prices (AI Studio
  pricing page, Nov 2026), USD per million tokens. A picture is billed as image
  output tokens — a fixed count per size — so its price is that count times the
  image-output rate. These are list prices applied to the token counts Gemini
  reports; they are not an invoice.

    Nano Banana 3 (gemini-nano-banana-3, released 8 Dec 2026 — the default):
      input $1.50; text and thinking out $7.50; images out $30.00 — 1K 1,120
      tokens ($0.0336), 2K 1,680 ($0.0504), 4K 3,767 ($0.113), 8K 11,340
      ($0.3402; an upscale size this pipeline never asks for). Batch is half
      price, but the app does not use the Batch API.
    Nano Banana 2.1 (gemini-nano-banana-2.1): input $1.50; text and thinking
      out $7.50; images out $30.00 — 1K 1,120 tokens ($0.0336), 2K 1,680
      ($0.0504), 4K 3,780 ($0.113).
    Nano Banana 2 (gemini-3.1-flash-image): input $0.50; text and thinking
      out $3.00; images out $60.00 — 512 747 tokens ($0.045), 1K 1,120
      ($0.067), 2K 1,680 ($0.101), 4K 2,520 ($0.151).

  Until Nov 2026 every model was costed at the Nano Banana 2 rates, so the
  "₹6.65 a mockup" figure was an estimate at the wrong model's prices. A model
  not listed here is still costed at the Nano Banana 2 rates — the dearer
  picture — so the cap errs on the safe side.
*/

export interface ImagePrice {
  /** USD per million input tokens (text and images). */
  inputPerM: number
  /** USD per million output text and thinking tokens. */
  textOutPerM: number
  /** USD per million output image tokens. */
  imageOutPerM: number
  /** Output image tokens per picture, by size — also the sizes the model offers. */
  imageTokens: Record<string, number>
}

export const IMAGE_PRICES: Record<string, ImagePrice> = {
  'gemini-nano-banana-3': { inputPerM: 1.5, textOutPerM: 7.5, imageOutPerM: 30, imageTokens: { '1K': 1120, '2K': 1680, '4K': 3767, '8K': 11340 } },
  'gemini-nano-banana-2.1': { inputPerM: 1.5, textOutPerM: 7.5, imageOutPerM: 30, imageTokens: { '1K': 1120, '2K': 1680, '4K': 3780 } },
  'gemini-3.1-flash-image': { inputPerM: 0.5, textOutPerM: 3, imageOutPerM: 60, imageTokens: { '512': 747, '1K': 1120, '2K': 1680, '4K': 2520 } },
}
const FALLBACK = IMAGE_PRICES['gemini-3.1-flash-image']!

export const priceOf = (model: string): ImagePrice => IMAGE_PRICES[model] ?? FALLBACK

/** The sizes the pipeline asks for, smallest last: the cost cap steps down this list. */
export const SIZE_ORDER = ['4K', '2K', '1K'] as const

export class ImageSizeError extends Error {}

/**
  The size asked for: IMAGE_AI_SIZE, upper-cased, 1K when unset. A size the
  model does not offer is refused here, by name — never quietly swapped for
  another.
*/
export function requestedImageSize(model: string): string {
  const raw = process.env.IMAGE_AI_SIZE?.trim()
  const size = raw ? raw.toUpperCase() : '1K'
  if (!(SIZE_ORDER as readonly string[]).includes(size)) {
    throw new ImageSizeError(`IMAGE_AI_SIZE="${raw}" is not a generation size this pipeline uses (1K, 2K or 4K).`)
  }
  if (IMAGE_PRICES[model] && !(size in IMAGE_PRICES[model]!.imageTokens)) {
    throw new ImageSizeError(`${model} does not generate at ${size} (it offers ${Object.keys(IMAGE_PRICES[model]!.imageTokens).join(', ')}).`)
  }
  return size
}

/** One picture at this size, in USD: IMAGE_AI_PRICE_<size> when set, else its image tokens at the model's rate. */
export function picturePriceUsd(model: string, size: string): number {
  const override = Number(process.env[`IMAGE_AI_PRICE_${size}`])
  if (Number.isFinite(override) && override > 0) return override
  const p = priceOf(model)
  return ((p.imageTokens[size] ?? p.imageTokens['1K'] ?? 1120) * p.imageOutPerM) / 1e6
}

/*
  The long side of a NATIVE picture at each size, from Google's table (3:2 is
  1264 / 2528 / 5056 px; 16:9 1376 / 2752 / 5504; 1:1 1024 / 2048 / 4096).
  The smallest of them, less a margin, is the floor a picture must reach to
  count as generated at that size rather than enlarged from a smaller one.
*/
const NATIVE_LONG_SIDE: Record<string, number> = { '512': 512, '1K': 1024, '2K': 2048, '4K': 4096 }
export function isNative(size: string, width: number, height: number): boolean {
  const need = NATIVE_LONG_SIDE[size]
  return !need || Math.max(width, height) >= need * 0.97
}

export interface UsageTokens {
  inputTokens?: number
  outputTokens?: number
  thinkingTokens?: number
  /** Output tokens Gemini reported as IMAGE (candidatesTokensDetails). */
  imageTokens?: number
  /** Output tokens Gemini reported as TEXT. */
  textTokens?: number
}

/*
  WHAT A CALL COST, from the tokens the provider reported, at the list prices
  above. Image tokens are the IMAGE share of the output when Gemini breaks it
  down; when it does not, the size's fixed image count is assumed and the rest
  of the output is costed as text. Thinking is billed as text output.
*/
export function costFromUsage(model: string, size: string, u: UsageTokens): { inputUsd: number; imageUsd: number; textUsd: number; totalUsd: number; imageTokensFrom: 'reported' | 'size table' } {
  const p = priceOf(model)
  const reported = typeof u.imageTokens === 'number' && u.imageTokens > 0
  const image = reported ? u.imageTokens! : p.imageTokens[size] ?? 1120
  const textOut = Math.max(0, (u.outputTokens ?? 0) - image) + (u.thinkingTokens ?? 0)
  const r = (v: number) => Math.round(v * 1e5) / 1e5
  const inputUsd = r(((u.inputTokens ?? 0) * p.inputPerM) / 1e6)
  const imageUsd = r((image * p.imageOutPerM) / 1e6)
  const textUsd = r((textOut * p.textOutPerM) / 1e6)
  return { inputUsd, imageUsd, textUsd, totalUsd: r(inputUsd + imageUsd + textUsd), imageTokensFrom: reported ? 'reported' : 'size table' }
}
