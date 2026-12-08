import test from 'node:test'
import assert from 'node:assert/strict'
import { MANUAL_PRICE_ERROR, MANUAL_PRICE_MAX, planManual, pricedVariants, readRupees } from './manual-price.mjs'

const now = new Date('2026-12-08T06:00:00Z')
const product = (over = {}) => ({ price: 120, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null, ...over })
const variant = (id, price, over = {}) => ({ id, isActive: true, price, ...over })
const CLEARED = { salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null }

test('a typed price is whole rupees, Rs 1 or more', () => {
  assert.equal(readRupees('125'), 125)
  assert.equal(readRupees(' 125 '), 125)
  assert.equal(readRupees(1), 1)
  assert.equal(readRupees(MANUAL_PRICE_MAX), MANUAL_PRICE_MAX)
  for (const bad of ['', ' ', '0', 0, '-5', -5, '12.5', 12.5, '1e3', 'abc', '12 0', null, undefined, MANUAL_PRICE_MAX + 1, NaN, Infinity, true, {}]) {
    assert.equal(readRupees(bad), null, String(bad))
  }
})

test('one price for a product with no option prices: the price is set, a sale is dropped, the move is recorded', () => {
  const plan = planManual(product(), [], { price: '125' }, now)
  assert.deepEqual(plan.product, { price: 125, ...CLEARED })
  assert.deepEqual(plan.variants, [])
  assert.deepEqual(plan.history, { oldPrice: 120, newPrice: 125, oldSalePrice: null, newSalePrice: null, changePercent: 4.2 })
  assert.equal(plan.changed, true)

  // A running sale was what the customer paid: the move is measured from it, and the sale goes.
  const sale = planManual(product({ price: 200, salePrice: 150, salePriceExpiresAt: new Date('2026-12-20T00:00:00Z') }), [], { price: 150 }, now)
  assert.deepEqual(sale.product, { price: 150, ...CLEARED })
  assert.deepEqual(sale.history, { oldPrice: 200, newPrice: 150, oldSalePrice: 150, newSalePrice: null, changePercent: 0 })
  // A sale that had ended was not: the move is measured from the regular price.
  const ended = planManual(product({ price: 200, salePrice: 150, salePriceExpiresAt: new Date('2026-12-01T00:00:00Z') }), [], { price: 150 }, now)
  assert.equal(ended.history.changePercent, -25)
})

test('the same price again changes nothing and records nothing', () => {
  const plan = planManual(product(), [variant('v1', null), variant('v2', null)], { price: 120 }, now)
  assert.deepEqual(plan, { product: { price: 120, ...CLEARED }, variants: [], history: null, changed: false })
})

test('a bad or missing price is refused in one sentence', () => {
  for (const input of [{}, null, undefined, { price: '' }, { price: 0 }, { price: '12.5' }, { price: -3 }, { variants: [{ id: 'v1', price: 5 }] }]) {
    assert.deepEqual(planManual(product(), [], input, now), { error: MANUAL_PRICE_ERROR })
  }
  assert.ok(MANUAL_PRICE_ERROR.includes('whole rupees'))
})

test('options are priced one by one only when some option has a price of its own', () => {
  assert.deepEqual(pricedVariants([]), [])
  assert.deepEqual(pricedVariants(undefined), [])
  assert.deepEqual(pricedVariants([variant('v1', null), variant('v2', null)]), [])
  const mixed = [variant('v1', 100), variant('v2', null), variant('v3', 300, { isActive: false })]
  assert.deepEqual(pricedVariants(mixed).map(v => v.id), ['v1', 'v2'])
  // Only a hidden option has its own price: nothing to price one by one.
  assert.deepEqual(pricedVariants([variant('v1', null), variant('v2', 300, { isActive: false })]), [])
})

test('option prices: every active option is named, the product takes the lowest, and only rows that change are written', () => {
  const variants = [variant('v1', 100), variant('v2', 150), variant('v3', 999, { isActive: false })]
  const plan = planManual(product({ price: 100 }), variants, { variants: [{ id: 'v1', price: '110' }, { id: 'v2', price: 150 }, { id: 'v3', price: 5 }, { id: 'other', price: 7 }] }, now)
  assert.deepEqual(plan.product, { price: 110, ...CLEARED })
  assert.deepEqual(plan.variants, [{ id: 'v1', price: 110 }])
  assert.equal(plan.history.changePercent, 10)

  // One left out, or one that is not a price: refused, nothing half-written.
  for (const sent of [[{ id: 'v1', price: 110 }], [{ id: 'v1', price: 110 }, { id: 'v2', price: 0 }], [], undefined]) {
    assert.deepEqual(planManual(product(), variants, { variants: sent, price: 500 }, now), { error: `${MANUAL_PRICE_ERROR}, for every option` })
  }
})

test('options that all cost the same keep no price of their own: they show the product\'s', () => {
  const variants = [variant('v1', 100), variant('v2', 150)]
  const plan = planManual(product({ price: 100 }), variants, { variants: [{ id: 'v1', price: 130 }, { id: 'v2', price: 130 }] }, now)
  assert.deepEqual(plan.product, { price: 130, ...CLEARED })
  assert.deepEqual(plan.variants, [{ id: 'v1', price: null }, { id: 'v2', price: null }])
})

test('an option with no price of its own, among priced ones, is given the price typed for it', () => {
  const variants = [variant('v1', 100), variant('v2', null)]
  const plan = planManual(product({ price: 100 }), variants, { variants: [{ id: 'v1', price: 100 }, { id: 'v2', price: 140 }] }, now)
  assert.deepEqual(plan.variants, [{ id: 'v2', price: 140 }])
  assert.equal(plan.history, null, 'the product price did not move')
  assert.equal(plan.changed, true)
})
