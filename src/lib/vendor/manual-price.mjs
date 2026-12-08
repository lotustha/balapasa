// "I set this price myself": a seller's own price for one product, which the catalog job then leaves alone
// (products.price_rule MANUAL). Pure: no database, no @/ imports; manual-price.test.mjs loads it under plain
// node, and the browser bundles it for the price dialog. The plan it returns has the shape of planReprice's
// (src/lib/daraz-price-rules.mjs), so one writer stores both.
//
// Whole rupees, never below 1. A sale is dropped: a price typed by the seller is the price.

export const MANUAL_PRICE_MAX = 10_000_000
export const MANUAL_PRICE_ERROR = `Enter a price in whole rupees, from 1 to ${MANUAL_PRICE_MAX.toLocaleString('en-IN')}`

const same = (a, b) => (a == null || b == null ? a == null && b == null : Math.abs(Number(a) - Number(b)) < 0.005)
const money = x => (x == null ? null : Number(x))
const round1 = n => Math.round(n * 10) / 10

/** What was typed → a whole number of rupees, or null. */
export function readRupees(raw) {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN
  return Number.isInteger(n) && n >= 1 && n <= MANUAL_PRICE_MAX ? n : null
}

/** The active variants a seller prices one by one: only when some variant has a price of its own. */
export function pricedVariants(variants) {
  const active = (variants ?? []).filter(v => v.isActive !== false)
  return active.some(v => v.price != null) ? active : []
}

/**
 * The seller's typed prices → what to write.
 *   product   { price, salePrice, salePriceExpiresAt }
 *   variants  [{ id, isActive, price }] of the product
 *   input     { price } for a product sold at one price, or { variants: [{ id, price }] } naming every active
 *             variant of a product whose variants have prices of their own. Then the product's price is the
 *             lowest of them, as the catalog job sets it.
 *   → { error } or { product: { price, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null },
 *       variants: [{ id, price }] (the rows that change), history | null, changed }
 * A product whose variants all cost the same keeps them without a price of their own (they show the product's).
 * An id that is not an active variant of this product is ignored.
 */
export function planManual(product, variants, input, now = new Date()) {
  const perVariant = pricedVariants(variants)
  let price
  const writes = []

  if (perVariant.length) {
    const typed = new Map((Array.isArray(input?.variants) ? input.variants : []).map(v => [String(v?.id), readRupees(v?.price)]))
    const prices = perVariant.map(v => typed.get(String(v.id)) ?? null)
    if (prices.some(p => p == null)) return { error: `${MANUAL_PRICE_ERROR}, for every option` }
    price = Math.min(...prices)
    const flat = prices.every(p => p === price)
    perVariant.forEach((v, i) => {
      const next = flat ? null : prices[i]
      if (!same(v.price, next)) writes.push({ id: v.id, price: next })
    })
  } else {
    price = readRupees(input?.price)
    if (price == null) return { error: MANUAL_PRICE_ERROR }
  }

  const old = { price: Number(product.price), salePrice: money(product.salePrice) }
  const next = { price, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null }
  const priceMoved = !same(old.price, next.price) || old.salePrice != null
  let history = null
  if (priceMoved) {
    // What the customer paid before: the sale price while its sale was running.
    const expired = product.salePriceExpiresAt != null && new Date(product.salePriceExpiresAt) <= now
    const before = !expired && old.salePrice != null && old.salePrice < old.price ? old.salePrice : old.price
    history = {
      oldPrice: old.price, newPrice: price, oldSalePrice: old.salePrice, newSalePrice: null,
      changePercent: before > 0 ? round1(((price - before) / before) * 100) : 0,
    }
  }
  const datesMoved = product.salePriceStartsAt != null || product.salePriceExpiresAt != null
  return { product: next, variants: writes, history, changed: priceMoved || datesMoved || writes.length > 0 }
}

// ── A new option on a product the seller priced ──────────────────────────────

export const NEW_OPTION_NOTE = 'New option from Daraz: check its price'

/**
 * The active options Daraz added after the seller last saved this product's price dialog. Only for a product
 * whose price the seller typed (MANUAL): the catalog job gives such an option a typed price (the highest of the
 * options' own, or the product's), which the seller has not seen. Saving the dialog again moves priceRuleAt
 * past them, so the list is empty.
 *   product   { priceRule, priceRuleAt }
 *   variants  [{ id, isActive, createdAt, attachedAt }]   attachedAt: when the catalog job last switched the
 *             option back on or moved it here from another product (product_variants.attached_at), or null
 */
export function newOptionIds(product, variants) {
  if (product?.priceRule !== 'MANUAL' || product.priceRuleAt == null) return []
  const saved = new Date(product.priceRuleAt).getTime()
  return (variants ?? [])
    .filter(v => v.isActive !== false && [v.createdAt, v.attachedAt].some(at => at != null && new Date(at).getTime() > saved))
    .map(v => v.id)
}
