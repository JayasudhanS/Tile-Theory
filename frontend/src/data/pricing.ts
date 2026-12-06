import type { Product } from './types'

/*
  RATES, brought to one unit — the same arithmetic the server uses for the PDF
  (backend/src/share/selection.ts), so what the salesperson sees while typing
  areas is what the client's document says.

  A tile is priced per square foot, per square metre or per piece. An estimate
  needs one unit: a square metre is 10.7639 sq ft, and a piece covers its own
  face. No price is "on request" — shown, never counted as zero.
*/

const SQFT_PER_SQM = 10.7639
const SQMM_PER_SQFT = 92_903.04

const faceSqft = (size: string): number | null => {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)/i.exec(size ?? '')
  return m ? (Number(m[1]) * Number(m[2])) / SQMM_PER_SQFT : null
}

/** Rupees per square foot, or null when the price is on request. */
export function ratePerSqft(p: Product): number | null {
  if (p.price == null) return null
  if (p.priceUnit === 'sqft') return p.price
  if (p.priceUnit === 'sqm') return p.price / SQFT_PER_SQM
  const face = faceSqft(p.size)
  return face ? p.price / face : null
}

export const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`

const UNIT: Record<string, string> = { sqft: 'sq ft', sqm: 'sq m', panel: 'piece' }
/** The rate as the admin entered it: "₹120 / sq ft", or "Price on request". */
export const listedRate = (p: Product) =>
  p.price == null ? 'Price on request' : `${rupees(p.price)} / ${UNIT[p.priceUnit ?? 'panel'] ?? 'piece'}`

/** rate × area, to the rupee; null when either is missing. */
export function amountFor(p: Product, areaSqft: number | null): number | null {
  const rate = ratePerSqft(p)
  return rate != null && areaSqft != null && areaSqft > 0 ? Math.round(rate * areaSqft) : null
}
