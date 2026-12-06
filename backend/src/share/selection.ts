import { getProduct, getCollection } from '../repo/cache.js'
import type { ApiProduct } from '../repo/catalogue.js'

/*
  A SELECTION OF TILES, shared from the Product Portfolio.

  The salesperson ticks the tiles a client asked about and sends just those,
  as one of two documents:

    details    each tile with its specifications and its rate;
    estimate   each tile's rate per square foot, the area it is wanted for,
               and the amount — with a total.

  A tile is named by its CODE only, as everywhere a client reads (the owner's
  rule); its name never appears.

  RATES. A tile is priced per square foot, per square metre, or per piece
  (the admin's choice). An estimate needs one unit, so everything is brought
  to rupees per square foot: a square metre is 10.7639 sq ft, and a piece
  covers its own face. A tile with no price is "on request" — listed, never
  counted as zero.
*/

const SQFT_PER_SQM = 10.7639
const SQMM_PER_SQFT = 92_903.04

export interface SelectionRow {
  product: ApiProduct
  collection: string
  /** Rupees per square foot, or null when the price is on request. */
  rate: number | null
  /** True when the salesperson set this rate by hand. */
  custom: boolean
  /** The rate as the admin entered it: "₹120 / sq ft", "₹450 / piece". */
  listed: string
  /** Square feet asked for, in an estimate; null when none was given. */
  area: number | null
  /** rate × area, rounded to the rupee; null when either is missing. */
  amount: number | null
  /** How many pieces cover that area, rounded up — what would be ordered. */
  pieces: number | null
}

export interface Selection {
  format: 'details' | 'estimate'
  rows: SelectionRow[]
  totalArea: number
  total: number
  /** True when some tile's amount could not be worked out, so the total is partial. */
  partial: boolean
}

const faceSqft = (size: string): number | null => {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)/i.exec(size ?? '')
  return m ? (Number(m[1]) * Number(m[2])) / SQMM_PER_SQFT : null
}

/** Rupees, the way they are written in India: 1,25,000. */
export const rupees = (n: number) => `Rs. ${Math.round(n).toLocaleString('en-IN')}`
const UNIT: Record<string, string> = { sqft: 'sq ft', sqm: 'sq m', panel: 'piece' }

export function ratePerSqft(p: ApiProduct): number | null {
  if (p.price == null) return null
  if (p.priceUnit === 'sqft') return p.price
  if (p.priceUnit === 'sqm') return p.price / SQFT_PER_SQM
  const face = faceSqft(p.size)
  return face ? p.price / face : null
}

export function selectionOf(bundle: { format?: string; sections: unknown[] }): Selection | null {
  if (bundle.format !== 'details' && bundle.format !== 'estimate') return null
  const rows: SelectionRow[] = []
  for (const s of bundle.sections as { kind?: string; productId?: string; areaSqft?: number; ratePerSqft?: number }[]) {
    if (s?.kind !== 'product' || !s.productId) continue
    const product = getProduct(s.productId)
    if (!product) continue
    /* A rate the salesperson typed wins over the catalogue price, for this share only. */
    const custom = typeof s.ratePerSqft === 'number' && s.ratePerSqft > 0 ? s.ratePerSqft : null
    const rate = custom ?? ratePerSqft(product)
    const area = typeof s.areaSqft === 'number' && s.areaSqft > 0 ? s.areaSqft : null
    const face = faceSqft(product.size)
    rows.push({
      product,
      collection: getCollection(product.collectionId)?.name ?? '',
      rate,
      custom: custom != null,
      listed: custom != null ? `Rs. ${tidyNumber(custom)} / sq ft` : product.price == null ? 'Price on request' : `${rupees(product.price)} / ${UNIT[product.priceUnit ?? 'panel'] ?? 'piece'}`,
      area,
      amount: rate != null && area != null ? Math.round(rate * area) : null,
      pieces: area != null && face ? Math.ceil(area / face - 1e-9) : null,
    })
  }
  return {
    format: bundle.format,
    rows,
    totalArea: rows.reduce((n, r) => n + (r.area ?? 0), 0),
    total: rows.reduce((n, r) => n + (r.amount ?? 0), 0),
    partial: bundle.format === 'estimate' && rows.some((r) => r.amount == null),
  }
}

/** "12.5" or "120": an area or a rate without trailing noise. */
export const tidyNumber = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })
