// The seller's price dialog for one product, the parts that are not drawing: which choice a stored rule is,
// what the chosen rule would make the price, and what to send. Pure; imports the rule files only, so the
// browser bundles it and product-price-view.test.mjs runs it under plain node.
import { effectiveRule, priceWith, visible } from '../../../scripts/daraz/margin.mjs'
import { asDefault, ruleWords } from '../../../scripts/daraz/shop-rule.mjs'
import { ruleOfDraft } from '../daraz-price-card.mjs'
import { MANUAL_PRICE_ERROR, readRupees } from './manual-price.mjs'

const rs = n => `Rs ${Number(n).toLocaleString('en-IN')}`

/** The five choices, in the seller's words. `shopRule` names the shop's rule in the first. */
export function priceChoices(shopRule) {
  return [
    { id: 'DEFAULT', label: `Use my shop's rule (${ruleWords(shopRule)})` },
    { id: 'SAME', label: 'Same as Daraz' },
    { id: 'PERCENT', label: 'A percent below or above Daraz' },
    { id: 'AMOUNT', label: 'Rupees below or above Daraz' },
    { id: 'MANUAL', label: 'I set this price myself' },
  ]
}

/**
 * The Daraz price the rule is worked from, as the server applies it: Daraz's sale price only while a sale is
 * running on the website too (a rule re-prices a running sale and never starts one), else the regular price.
 *   state  { daraz: { price, salePrice }, site: { salePrice } }
 */
export function darazBase(state) {
  const { price, salePrice } = state.daraz
  if (price == null) return null
  return state.site.salePrice != null && salePrice != null && salePrice < price ? salePrice : price
}

/**
 * What the dialog would save, and the line that says what it does.
 *   draft   { choice, direction, amount, price, options: { [variantId]: typed } }
 *   state   the GET answer (SellerPriceState)
 * → { error } or { body, line, note }: body is the PUT body; line the resulting price in words (null when it
 *   cannot be worked out yet); note what happens next.
 */
export function readDraft(draft, state) {
  if (draft.choice === 'MANUAL') {
    const note = 'The daily copy from Daraz will not change this price again, and a Daraz sale price is not copied. Stock, pictures and the description still follow Daraz.'
    if (state.options.length) {
      const variants = state.options.map(o => ({ id: o.id, price: readRupees(draft.options?.[o.id] ?? '') }))
      if (variants.some(v => v.price == null)) return { error: `${MANUAL_PRICE_ERROR}, for every option` }
      const lowest = Math.min(...variants.map(v => v.price))
      return { body: { mode: 'MANUAL', variants }, line: `Your price here: from ${rs(lowest)}`, note }
    }
    const price = readRupees(draft.price ?? '')
    if (price == null) return { error: MANUAL_PRICE_ERROR }
    return { body: { mode: 'MANUAL', price }, line: `Your price here: ${rs(price)}`, note }
  }

  const rule = ruleOfDraft(draft)
  if (rule.error) return { error: rule.error }
  const own = rule.mode === 'DEFAULT' ? null : { mode: rule.mode, value: rule.value }
  const effective = effectiveRule(own, asDefault(state.shopRule))
  const base = darazBase(state)
  const note = 'The price here keeps following Daraz every morning, by this rule.'
  if (base == null) {
    return {
      body: rule, line: null,
      note: 'The Daraz price of this product is not stored yet. Your choice is saved now, and the price changes with the next copy from Daraz (every morning).',
    }
  }
  const here = visible(priceWith(effective, { price: base, salePrice: null, variants: [] }))
  return { body: rule, line: `Daraz ${rs(base)} → your price here ${rs(here)}`, note }
}

/** The sentence after a save. `applied`: the server wrote the price from the stored Daraz figures (or the typed price). */
export function savedNote(name, state, applied) {
  if (state.rule.mode === 'MANUAL') return `Saved. ${name} is now ${rs(state.site.visible)} here, and stays at the price you set.`
  if (!applied) return `Saved. The price of ${name} changes with the next copy from Daraz (every morning).`
  return `Saved. ${name} is now ${rs(state.site.visible)} here.`
}

/** The draft a state opens with: its stored rule, and the prices it has now in the "I set this price myself" fields. */
export function draftOfState(state) {
  const value = Number(state.rule.value) || 0
  return {
    choice: state.rule.mode,
    direction: value > 0 ? 'above' : 'below',
    amount: value ? String(Math.abs(value)) : '',
    price: String(Math.round(state.site.visible)),
    options: Object.fromEntries(state.options.map(o => [o.id, String(Math.round(o.price))])),
  }
}
