// The product edit page's Daraz price card, the parts that are not drawing: the rule control's draft and the
// live preview line. Imports margin.mjs only (pure, no imports of its own), so the browser bundles it and
// daraz-price-card.test.mjs runs it under plain node. The figures are the ones PUT will write: priceWith.
import { effectiveRule, parseRule, priceWith, visible } from '../../scripts/daraz/margin.mjs'

const rs = n => `Rs ${Number(n).toLocaleString('en-IN')}`

/** The card's rule ({ mode, value }, mode DEFAULT for the shop default) → the control: choice, Above/Below, a number. */
export function draftOf(rule) {
  const value = Number(rule?.value) || 0
  return { choice: rule?.mode ?? 'DEFAULT', direction: value < 0 ? 'below' : 'above', amount: value ? String(Math.abs(value)) : '' }
}

/** The control → what PUT takes ({ mode, value }), or { error } for a number out of range. */
export function ruleOfDraft(draft) {
  const { choice } = draft
  if (choice !== 'AMOUNT' && choice !== 'PERCENT') {
    const out = parseRule(choice, 0)
    return out.error ? { error: out.error } : { mode: choice, value: 0 }
  }
  const raw = String(draft.amount ?? '').trim()
  if (!/^\d+(\.\d+)?$/.test(raw)) return { error: choice === 'PERCENT' ? 'Enter a percentage' : 'Enter a whole number of rupees' }
  const signed = draft.direction === 'below' ? -Number(raw) : Number(raw)
  const out = parseRule(choice, signed)
  return out.error ? { error: out.error } : { mode: choice, value: out.rule.value }
}

/** Settings → Daraz, the default margin control (choice NONE / AMOUNT / PERCENT) → { mode, value } or { error }. */
export function defaultOfDraft(draft) {
  if (draft.choice === 'NONE') return { mode: 'NONE', value: 0 }
  if (draft.choice !== 'AMOUNT' && draft.choice !== 'PERCENT') return { error: 'Choose None, Amount or Percent' }
  return ruleOfDraft(draft)
}

/** A shop default in words: 'None (same as Daraz)', '10% above Daraz', 'Rs 50 below Daraz'. */
export function defaultWords(shopDefault) {
  const value = Number(shopDefault?.value) || 0
  if (!shopDefault || shopDefault.mode === 'NONE' || value === 0) return 'None (same as Daraz)'
  const side = value > 0 ? 'above' : 'below'
  return shopDefault.mode === 'PERCENT' ? `${Math.abs(value)}% ${side} Daraz` : `${rs(Math.abs(value))} ${side} Daraz`
}

/**
 * The preview under the rule control.
 *   rule         { mode, value } from ruleOfDraft (DEFAULT = the shop default)
 *   shopDefault  { mode: NONE|AMOUNT|PERCENT, value }
 *   daraz        { price, salePrice } stored, or price null before the first sync or Check now
 * → { line, note }: line is the resulting price (null when it cannot be worked out), note explains the rule.
 */
export function previewOf(rule, shopDefault, daraz) {
  const own = rule.mode === 'DEFAULT' ? null : { mode: rule.mode, value: rule.value }
  const effective = effectiveRule(own, shopDefault)
  if (effective.mode === 'MANUAL') {
    return { line: null, note: "Manual: the daily sync will not change this product's prices. Set them in the price fields above." }
  }
  const note = 'The price fields above are rewritten from Daraz when you save this rule, and again on every daily sync.'
  if (daraz?.price == null) {
    return { line: null, note: `No Daraz price is stored yet. The rule is saved now and applied after the next daily sync or Check now. ${note}` }
  }
  const r = priceWith(effective, { price: daraz.price, salePrice: daraz.salePrice ?? null, variants: [] })
  const site = visible(r)
  const base = visible({ price: daraz.price, salePrice: daraz.salePrice ?? null })
  const diff = Math.round((site - base) * 100) / 100
  const line = diff === 0
    ? `Website price will be ${rs(site)}, the same as Daraz.`
    : `Website price will be ${rs(site)} (Daraz ${rs(base)} ${diff > 0 ? 'plus' : 'minus'} ${rs(Math.abs(diff))}).`
  return { line, note }
}
