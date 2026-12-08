import test from 'node:test'
import assert from 'node:assert/strict'
import { darazBase, draftOfState, priceChoices, readDraft, savedNote } from './product-price-view.mjs'
import { planReprice } from '../daraz-price-rules.mjs'
import { planManual, MANUAL_PRICE_ERROR } from './manual-price.mjs'
import { effectiveRule } from '../../../scripts/daraz/margin.mjs'
import { asDefault } from '../../../scripts/daraz/shop-rule.mjs'

const SHOP_RULE = { mode: 'PERCENT', value: -8 }
const state = (over = {}) => ({
  id: 'p1', name: 'Lamp',
  daraz: { price: 130, salePrice: null, visible: 130, checkedAt: '2026-12-08T01:00:00.000Z' },
  site: { price: 120, salePrice: null, visible: 120 },
  rule: { mode: 'DEFAULT', value: 0 }, shopRule: SHOP_RULE, shopRuleWords: '8% below Daraz', options: [],
  ...over,
})
const draft = (over = {}) => ({ ...draftOfState(state()), ...over })

test('the choices are in the seller\'s words, and the first names the shop\'s rule', () => {
  assert.deepEqual(priceChoices(SHOP_RULE).map(c => c.id), ['DEFAULT', 'SAME', 'PERCENT', 'AMOUNT', 'MANUAL'])
  assert.equal(priceChoices(SHOP_RULE)[0].label, "Use my shop's rule (8% below Daraz)")
  assert.equal(priceChoices({ mode: 'SAME', value: 0 })[0].label, "Use my shop's rule (Same as Daraz)")
  assert.equal(priceChoices(SHOP_RULE)[4].label, 'I set this price myself')
})

test('a state opens on its stored rule, below Daraz unless the rule is above, with today\'s prices ready to edit', () => {
  assert.deepEqual(draftOfState(state()), { choice: 'DEFAULT', direction: 'below', amount: '', price: '120', options: {} })
  assert.deepEqual(draftOfState(state({ rule: { mode: 'AMOUNT', value: -20 } })), { choice: 'AMOUNT', direction: 'below', amount: '20', price: '120', options: {} })
  assert.deepEqual(draftOfState(state({ rule: { mode: 'PERCENT', value: 12.5 } })).direction, 'above')
  const withOptions = state({ options: [{ id: 'v1', title: 'Red', price: 120, darazPrice: 130 }, { id: 'v2', title: 'Blue', price: 150, darazPrice: 160 }] })
  assert.deepEqual(draftOfState(withOptions).options, { v1: '120', v2: '150' })
})

test('the owner\'s example: the shop\'s rule turns Daraz Rs 130 into Rs 120', () => {
  const out = readDraft(draft(), state())
  assert.deepEqual(out.body, { mode: 'DEFAULT', value: 0 })
  assert.equal(out.line, 'Daraz Rs 130 → your price here Rs 120')
  assert.ok(out.note.includes('every morning'))
})

test('each rule shows the price the server will write', () => {
  const cases = [
    [{ choice: 'SAME' }, { mode: 'SAME', value: 0 }, 130],
    [{ choice: 'PERCENT', amount: '10', direction: 'above' }, { mode: 'PERCENT', value: 10 }, 143],
    [{ choice: 'PERCENT', amount: '2.5', direction: 'below' }, { mode: 'PERCENT', value: -2.5 }, 127],
    [{ choice: 'AMOUNT', amount: '20', direction: 'below' }, { mode: 'AMOUNT', value: -20 }, 110],
    [{ choice: 'AMOUNT', amount: '500', direction: 'below' }, { mode: 'AMOUNT', value: -500 }, 1],
  ]
  for (const [over, body, price] of cases) {
    const out = readDraft(draft(over), state())
    assert.deepEqual(out.body, body)
    assert.equal(out.line, `Daraz Rs 130 → your price here Rs ${price}`)
    // The server's own planner, from the same stored figures.
    const product = { price: 120, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null, darazPrice: 130, darazSalePrice: null }
    const plan = planReprice(product, [], effectiveRule(body, asDefault(SHOP_RULE)))
    assert.equal(plan.product.price, price, JSON.stringify(body))
  }
})

test('a number out of range or not a number is refused before anything is sent', () => {
  for (const over of [{ choice: 'PERCENT', amount: '' }, { choice: 'PERCENT', amount: '60', direction: 'below' }, { choice: 'PERCENT', amount: '101', direction: 'above' },
    { choice: 'AMOUNT', amount: '1.5' }, { choice: 'AMOUNT', amount: 'x' }, { choice: 'AMOUNT', amount: '100001' }]) {
    const out = readDraft(draft(over), state())
    assert.ok(out.error, JSON.stringify(over))
    assert.equal(out.body, undefined)
  }
})

test('a Daraz sale counts only while a sale runs here too, as the server applies it', () => {
  const sale = { price: 200, salePrice: 150, visible: 150, checkedAt: null }
  assert.equal(darazBase(state({ daraz: sale, site: { price: 184, salePrice: 138, visible: 138 } })), 150)
  assert.equal(darazBase(state({ daraz: sale, site: { price: 184, salePrice: null, visible: 184 } })), 200)
  assert.equal(darazBase(state({ daraz: { price: null, salePrice: null, visible: null, checkedAt: null } })), null)
})

test('before the first copy that stores a Daraz price, the choice is saved and the seller is told it waits', () => {
  const out = readDraft(draft({ choice: 'SAME' }), state({ daraz: { price: null, salePrice: null, visible: null, checkedAt: null } }))
  assert.deepEqual(out.body, { mode: 'SAME', value: 0 })
  assert.equal(out.line, null)
  assert.ok(out.note.includes('not stored yet') && out.note.includes('next copy from Daraz'))
})

test('"I set this price myself": one price, in whole rupees, sent as the server reads it', () => {
  const out = readDraft(draft({ choice: 'MANUAL', price: ' 125 ' }), state())
  assert.deepEqual(out.body, { mode: 'MANUAL', price: 125 })
  assert.equal(out.line, 'Your price here: Rs 125')
  assert.ok(out.note.includes('will not change this price'))
  assert.equal(planManual({ price: 120, salePrice: null }, [], out.body).product.price, 125)
  for (const price of ['', '0', '12.5', 'abc', '-4']) assert.deepEqual(readDraft(draft({ choice: 'MANUAL', price }), state()), { error: MANUAL_PRICE_ERROR })
})

test('"I set this price myself" for a product with option prices: every option is priced, the product shows the lowest', () => {
  const s = state({ options: [{ id: 'v1', title: 'Red', price: 120, darazPrice: 130 }, { id: 'v2', title: 'Blue', price: 150, darazPrice: 160 }] })
  const out = readDraft({ ...draftOfState(s), choice: 'MANUAL', options: { v1: '110', v2: '140' } }, s)
  assert.deepEqual(out.body, { mode: 'MANUAL', variants: [{ id: 'v1', price: 110 }, { id: 'v2', price: 140 }] })
  assert.equal(out.line, 'Your price here: from Rs 110')
  const plan = planManual({ price: 120, salePrice: null }, [{ id: 'v1', isActive: true, price: 120 }, { id: 'v2', isActive: true, price: 150 }], out.body)
  assert.equal(plan.product.price, 110)
  assert.ok(readDraft({ ...draftOfState(s), choice: 'MANUAL', options: { v1: '110', v2: '' } }, s).error.endsWith('for every option'))
})

test('the sentence after a save', () => {
  assert.equal(savedNote('Lamp', state({ site: { price: 110, salePrice: null, visible: 110 }, rule: { mode: 'AMOUNT', value: -20 } }), true), 'Saved. Lamp is now Rs 110 here.')
  assert.equal(savedNote('Lamp', state({ rule: { mode: 'SAME', value: 0 } }), false), 'Saved. The price of Lamp changes with the next copy from Daraz (every morning).')
  assert.equal(savedNote('Lamp', state({ site: { price: 125, salePrice: null, visible: 125 }, rule: { mode: 'MANUAL', value: 0 } }), true), 'Saved. Lamp is now Rs 125 here, and stays at the price you set.')
})
