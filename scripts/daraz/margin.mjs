// The house shop's margin over Daraz: website price = Daraz price plus a rule, either the shop default
// (Settings → Daraz, marginMode / marginValue in the controls JSON) or a product's own rule
// (products.price_rule / price_rule_value). Used by the daily sync, the admin API and the edit page's
// preview, so it is pure and imports nothing: the browser bundles it too.
//
// PERCENT: Daraz × (1 + value ÷ 100). AMOUNT: Daraz + value. Both apply to the regular price, the sale
// price and each variant's own price; whole rupees, never below 1, and a sale that is no longer below
// the price is dropped. SAME: the Daraz price. MANUAL: the sync leaves the product's prices alone.

/** The vendor shop's percent bounds (catalog-rules.mjs re-exports these two). */
export const PERCENT_MIN = -50
export const PERCENT_MAX = 100
export const AMOUNT_MAX = 100000

const PERCENT_ERROR = `Enter a percentage between ${PERCENT_MIN} and ${PERCENT_MAX}`
const AMOUNT_ERROR = `Enter a whole number of rupees between ${-AMOUNT_MAX} and ${AMOUNT_MAX}`

function numberOf(raw) {
  if (typeof raw === 'number') return raw
  if (typeof raw === 'string' && /^[+-]?\d+(\.\d+)?$/.test(raw.trim())) return Number(raw.trim())
  return NaN
}

function parseValue(mode, raw) {
  const n = numberOf(raw)
  if (mode === 'PERCENT') {
    if (!Number.isFinite(n) || n < PERCENT_MIN || n > PERCENT_MAX) return { error: PERCENT_ERROR }
    return { value: Math.round(n * 10) / 10 || 0 }
  }
  if (!Number.isInteger(n) || n < -AMOUNT_MAX || n > AMOUNT_MAX) return { error: AMOUNT_ERROR }
  return { value: n || 0 }
}

/** 'DEFAULT' → { rule: null }. Else { rule: { mode: 'SAME'|'AMOUNT'|'PERCENT'|'MANUAL', value } } or { error }. value is 0 for SAME and MANUAL. */
export function parseRule(mode, value) {
  if (mode === 'DEFAULT') return { rule: null }
  if (mode === 'SAME' || mode === 'MANUAL') return { rule: { mode, value: 0 } }
  if (mode === 'AMOUNT' || mode === 'PERCENT') {
    const v = parseValue(mode, value)
    return v.error ? { error: v.error } : { rule: { mode, value: v.value } }
  }
  return { error: 'Choose a price rule' }
}

/** → { mode: 'NONE'|'AMOUNT'|'PERCENT', value } or { error }. */
export function parseDefault(mode, value) {
  if (mode === 'NONE') return { mode, value: 0 }
  if (mode === 'AMOUNT' || mode === 'PERCENT') {
    const v = parseValue(mode, value)
    return v.error ? { error: v.error } : { mode, value: v.value }
  }
  return { error: 'Choose None, Amount or Percent' }
}

/** A product row's stored rule (price_rule, price_rule_value) → a rule, or null for the shop default.
 *  Anything that does not parse is treated as no rule. */
export function ruleOfRow(priceRule, priceRuleValue) {
  if (priceRule == null || priceRule === 'DEFAULT') return null
  const out = parseRule(priceRule, priceRuleValue ?? 0)
  return out.error ? null : out.rule
}

const SAME = own => ({ mode: 'SAME', value: 0, own })
const isMargin = mode => mode === 'AMOUNT' || mode === 'PERCENT'

/** product rule (or null) over the shop default → { mode: 'SAME'|'AMOUNT'|'PERCENT'|'MANUAL', value, own: boolean }. NONE and a zero value become SAME. */
export function effectiveRule(productRule, shopDefault) {
  if (productRule) {
    const { mode } = productRule
    const value = Number(productRule.value) || 0
    if (mode === 'MANUAL') return { mode, value: 0, own: true }
    if (isMargin(mode) && value !== 0) return { mode, value, own: true }
    return SAME(true)
  }
  const value = Number(shopDefault?.value) || 0
  if (shopDefault && isMargin(shopDefault.mode) && value !== 0) return { mode: shopDefault.mode, value, own: false }
  return SAME(false)
}

/** True for AMOUNT or PERCENT with a non-zero value. */
export function underMargin(effective) {
  return Boolean(effective) && isMargin(effective.mode) && Number(effective.value) !== 0
}

/** { price, salePrice } → what the customer pays (salePrice when set and below price). */
export function visible(p) {
  if (p?.price == null) return null
  return p.salePrice != null && Number(p.salePrice) < Number(p.price) ? Number(p.salePrice) : Number(p.price)
}

// The rule as a function of one Daraz figure, or null for MANUAL.
function stepOf(effective) {
  const mode = effective?.mode ?? 'SAME'
  const value = Number(effective?.value) || 0
  if (mode === 'MANUAL') return null
  if (mode === 'PERCENT' && value !== 0) return x => Math.max(1, Math.round(Number(x) * (1 + value / 100)))
  if (mode === 'AMOUNT' && value !== 0) return x => Math.max(1, Math.round(Number(x) + value))
  return x => Number(x)
}

/** daraz: { price, salePrice, variants: [{ key, price }] } (variant price = what the shopper pays for it on Daraz).
 *  → { price, salePrice, variants: [{ key, price|null }] }; variant price is null when every variant's result equals the product's visible result. null for MANUAL. */
export function priceWith(effective, daraz) {
  const step = stepOf(effective)
  if (!step) return null
  const price = daraz.price == null ? null : step(daraz.price)
  let salePrice = daraz.salePrice == null ? null : step(daraz.salePrice)
  // Rounding or the floor of 1 can close the gap: a sale that is no longer below the price is no sale.
  if (salePrice != null && !(price != null && salePrice < price)) salePrice = null
  const shown = visible({ price, salePrice })
  const variants = (daraz.variants ?? []).map(v => ({ key: v.key, price: v.price == null ? null : step(v.price) }))
  const flat = variants.every(v => v.price == null || v.price === shown)
  return { price, salePrice, variants: flat ? variants.map(v => ({ key: v.key, price: null })) : variants }
}

/** A mapped product (map.mjs shape) under the rule: same object back for SAME; MANUAL is the caller's business. */
export function applyMargin(mapped, effective) {
  if (!underMargin(effective)) return mapped
  const own = visible(mapped)
  const variants = mapped.variants ?? []
  const r = priceWith(effective, {
    price: mapped.price,
    salePrice: mapped.salePrice,
    variants: variants.map(v => ({ key: v.sku, price: v.price ?? own })),
  })
  const out = { ...mapped, price: r.price, salePrice: r.salePrice, variants: variants.map((v, i) => ({ ...v, price: r.variants[i].price })) }
  if (out.salePrice == null) {
    out.salePriceStartsAt = null
    out.salePriceExpiresAt = null
  }
  return out
}

const round1 = n => Math.round(n * 10) / 10
const known = x => x != null && Number.isFinite(Number(x))

/** → { diff, percent (one decimal), status: 'same'|'higher'|'lower' } of site against Daraz; null when either is missing. */
export function compare(darazVisible, siteVisible) {
  if (!known(darazVisible) || !known(siteVisible)) return null
  const daraz = Number(darazVisible), site = Number(siteVisible)
  const diff = Math.round((site - daraz) * 100) / 100
  const status = Math.abs(diff) < 0.005 ? 'same' : diff > 0 ? 'higher' : 'lower'
  if (status === 'same') return { diff: 0, percent: 0, status }
  return { diff, percent: daraz > 0 ? round1((diff / daraz) * 100) : 0, status }
}

/** A default (or effective rule) in a few characters, for the run summary: 'none', '+10%', '-Rs 50'. */
export function defaultText(rule) {
  const value = Number(rule?.value) || 0
  if (!rule || !isMargin(rule.mode) || value === 0) return 'none'
  const sign = value > 0 ? '+' : '-'
  return rule.mode === 'PERCENT' ? `${sign}${Math.abs(value)}%` : `${sign}Rs ${Math.abs(value)}`
}
