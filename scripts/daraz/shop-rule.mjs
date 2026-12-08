// A seller shop's price rule over its Daraz prices, and the platform's starting rule for new seller shops.
// Pure, and imports margin.mjs only (which imports nothing): the catalog job, the vendor API and the browser
// all read a shop's rule through this file, so the example a seller sees is the price the job writes.
//
// What is stored on a shop (shops.price_rule, price_percent, price_amount):
//   price_rule NULL       the shop was never given a rule by this feature: its percent in price_percent is
//                         applied by catalog-rules.mjs applyPriceRule exactly as before (`legacy`)
//   price_rule 'SAME'     the Daraz price
//   price_rule 'PERCENT'  Daraz × (1 + price_percent ÷ 100), by margin.mjs
//   price_rule 'AMOUNT'   Daraz + price_amount rupees, by margin.mjs
// price_percent is kept in step (0 for SAME and AMOUNT), so it never holds a percent that is not in force.
import { parseRule, priceWith, visible } from './margin.mjs'

/** The app_settings key of the platform's starting rule. The VENDOR_ prefix keeps the generic settings route out. */
export const SELLER_DEFAULT_KEY = 'VENDOR_PRICE_DEFAULT'

const SAME = legacy => ({ mode: 'SAME', value: 0, legacy })
/** @returns {number} the value in the bounds of margin.mjs, or 0 */
const valueOf = (mode, raw) => {
  const out = parseRule(mode, raw ?? 0)
  return out.error || !out.rule ? 0 : out.rule.value
}

/** A shops row ({ priceRule, pricePercent, priceAmount }) → { mode: 'SAME'|'PERCENT'|'AMOUNT', value, legacy }.
 *  A zero value is SAME. Anything that does not read as a rule is the legacy percent. */
export function shopRuleOfRow(row) {
  const mode = row?.priceRule ?? null
  if (mode === 'SAME') return SAME(false)
  if (mode === 'AMOUNT') {
    const value = valueOf('AMOUNT', row.priceAmount)
    return value ? { mode: 'AMOUNT', value, legacy: false } : SAME(false)
  }
  if (mode === 'PERCENT') {
    const value = valueOf('PERCENT', row.pricePercent)
    return value ? { mode: 'PERCENT', value, legacy: false } : SAME(false)
  }
  const percent = Number(row?.pricePercent)
  return Number.isFinite(percent) && percent !== 0 ? { mode: 'PERCENT', value: percent, legacy: true } : SAME(true)
}

/** What a seller chose → { rule: { mode: 'SAME'|'PERCENT'|'AMOUNT', value } } or { error }. A zero value is SAME. */
export function parseShopRule(mode, value) {
  if (mode !== 'SAME' && mode !== 'PERCENT' && mode !== 'AMOUNT') return { error: 'Choose Same as Daraz, Percent or Rupees' }
  const out = parseRule(mode, value)
  if (out.error) return { error: out.error }
  return { rule: out.rule.value === 0 ? { mode: 'SAME', value: 0 } : { mode, value: out.rule.value } }
}

/** A rule → the three columns of its shops row. */
export function shopRuleColumns(rule) {
  if (rule?.mode === 'PERCENT' && rule.value) return { priceRule: 'PERCENT', pricePercent: rule.value, priceAmount: null }
  if (rule?.mode === 'AMOUNT' && rule.value) return { priceRule: 'AMOUNT', pricePercent: 0, priceAmount: rule.value }
  return { priceRule: 'SAME', pricePercent: 0, priceAmount: null }
}

/** A shop's rule as margin.mjs's "shop default" ({ mode: 'NONE'|'AMOUNT'|'PERCENT', value }), for effectiveRule. */
export function asDefault(rule) {
  const value = Number(rule?.value) || 0
  return (rule?.mode === 'PERCENT' || rule?.mode === 'AMOUNT') && value !== 0 ? { mode: rule.mode, value } : { mode: 'NONE', value: 0 }
}

const rs = n => `Rs ${Number(n).toLocaleString('en-IN')}`

/** 'Same as Daraz', '8% below Daraz', 'Rs 50 above Daraz'. MANUAL (a product's own): 'Price set by you'. */
export function ruleWords(rule) {
  if (rule?.mode === 'MANUAL') return 'Price set by you'
  const value = Number(rule?.value) || 0
  if (!rule || (rule.mode !== 'PERCENT' && rule.mode !== 'AMOUNT') || value === 0) return 'Same as Daraz'
  const side = value > 0 ? 'above' : 'below'
  return rule.mode === 'PERCENT' ? `${Math.abs(value)}% ${side} Daraz` : `${rs(Math.abs(value))} ${side} Daraz`
}

/** The two Daraz prices every worked example uses: the owner's own example, and a round larger one. */
export const EXAMPLE_PRICES = [130, 1000]

/** What a Daraz price becomes under a rule, by the arithmetic the catalog job uses. */
export function priceUnder(rule, darazPrice) {
  return visible(priceWith(asDefault(rule), { price: darazPrice, salePrice: null, variants: [] }))
}

/** 'Daraz Rs 130 → your price here Rs 120'. `here` is the words for the website side. */
export function workedExample(rule, darazPrice = EXAMPLE_PRICES[0], here = 'your price here') {
  return `Daraz ${rs(darazPrice)} → ${here} ${rs(priceUnder(rule, darazPrice))}`
}

// ── The platform's starting rule for new seller shops ────────────────────────

/** The stored setting ('{"percent":-8}') → the percent; 0 (same as Daraz) for no row or anything unreadable. */
export function parseSellerDefault(raw) {
  try {
    const saved = raw ? JSON.parse(raw) : null
    return saved && typeof saved === 'object' ? valueOf('PERCENT', saved.percent) : 0
  } catch {
    return 0
  }
}

/** What an admin typed → { percent, value } (value is the setting to store) or { error }. */
export function parseDefaultPercent(raw) {
  const out = parseRule('PERCENT', raw)
  if (out.error) return { error: out.error }
  return { percent: out.rule.value, value: JSON.stringify({ percent: out.rule.value }) }
}

/** The rule a shop created now starts on. */
export function newShopRule(percent) {
  const value = valueOf('PERCENT', percent)
  return value ? { mode: 'PERCENT', value } : { mode: 'SAME', value: 0 }
}
