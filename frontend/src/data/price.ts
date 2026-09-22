import type { Product } from './types'

/*
  Formatting a price, in one place.

  The number is stored as whole rupees so it can be sorted, filtered and totalled
  (see the schema note). Turning it into something a customer reads is a display
  decision, and it needs to happen identically on a card, in a detail page and in
  a PDF — otherwise the same slab is "₹3,499" in one place and "Rs. 3499" in
  another on the same screen.

  `Intl.NumberFormat` with the en-IN locale is doing real work here: Indian
  digit grouping is 2,2,3 rather than 3,3,3, so ₹1,25,000 is correct and
  ₹125,000 is not. Hard-coding a thousands separator would get this wrong for
  exactly the customers this app is for.
*/

const RUPEES = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
})

const UNIT: Record<NonNullable<Product['priceUnit']>, string> = {
  panel: 'per panel',
  sqft: 'per sq ft',
  sqm: 'per m²',
}

export interface FormattedPrice {
  /** e.g. "₹5,890" */
  amount: string
  /** e.g. "per panel" */
  unit: string
  /** e.g. "₹5,890 per panel" */
  full: string
}

/**
 * Null when the product carries no price — the caller decides what to say, and
 * every caller must say SOMETHING rather than rendering an empty field.
 */
export function formatPrice(product: Product): FormattedPrice | null {
  if (product.price == null) return null
  const amount = RUPEES.format(product.price)
  const unit = UNIT[product.priceUnit ?? 'panel']
  return { amount, unit, full: `${amount} ${unit}` }
}
