import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyDeliveryRules, EXPRESS_FEE, DEFAULT_FREE_THRESHOLD } from './rules.ts'
import { EXPRESS_FEE as ZONE_EXPRESS_FEE } from '../delivery-zone.ts'
import { minimumDeliveryCharge } from '../delivery-floor.ts'

// Every expected figure below was worked by hand from CheckoutClient.tsx (the block that computes
// nonFreeSubtotal, proratedFactor, freeDelivery, rawDelivery and deliveryCharge), which is what the
// customer sees today.
const base = (over = {}) => ({
  baseCharge: 120,
  subtotal: 1000,
  deliveryMode: 'PAID',
  freeThreshold: 5000,
  items: [{ lineTotal: 1000, freeDelivery: false }],
  subsidy: 0,
  express: false,
  expressEligible: false,
  ...over,
})

test('Express fee matches the one /api/orders charges (delivery-zone.ts)', () => {
  assert.equal(EXPRESS_FEE, 150)
  assert.equal(EXPRESS_FEE, ZONE_EXPRESS_FEE)
  assert.equal(DEFAULT_FREE_THRESHOLD, 5000)
})

test('plain paid order: the courier charge as quoted', () => {
  assert.deepEqual(applyDeliveryRules(base()), { finalCharge: 120, free: false, reason: null })
})

test('store-wide FREE mode: nothing to pay, whatever the cart', () => {
  assert.deepEqual(applyDeliveryRules(base({ deliveryMode: 'FREE' })), { finalCharge: 0, free: true, reason: 'FREE_MODE' })
  // Express is not offered in FREE mode (no option is picked; the server refuses it), so it stays free.
  assert.deepEqual(
    applyDeliveryRules(base({ deliveryMode: 'FREE', express: true, expressEligible: true })),
    { finalCharge: 0, free: true, reason: 'FREE_MODE' },
  )
})

test('any mode other than FREE is paid', () => {
  assert.equal(applyDeliveryRules(base({ deliveryMode: 'free' })).finalCharge, 120)
  assert.equal(applyDeliveryRules(base({ deliveryMode: '' })).finalCharge, 120)
})

test('subtotal at or over the threshold is free; one rupee under is not', () => {
  const at = applyDeliveryRules(base({ subtotal: 5000, items: [{ lineTotal: 5000, freeDelivery: false }], baseCharge: 150 }))
  assert.deepEqual(at, { finalCharge: 0, free: true, reason: 'THRESHOLD' })
  const over = applyDeliveryRules(base({ subtotal: 7200, items: [{ lineTotal: 7200, freeDelivery: false }] }))
  assert.deepEqual(over, { finalCharge: 0, free: true, reason: 'THRESHOLD' })
  const under = applyDeliveryRules(base({ subtotal: 4999, items: [{ lineTotal: 4999, freeDelivery: false }], baseCharge: 150 }))
  assert.deepEqual(under, { finalCharge: 150, free: false, reason: null })
})

test('a missing threshold setting means 5000, as the browser (store-config ?? 5000) and the floor do', () => {
  const r = applyDeliveryRules(base({ freeThreshold: null, subtotal: 5000, items: [{ lineTotal: 5000, freeDelivery: false }] }))
  assert.deepEqual(r, { finalCharge: 0, free: true, reason: 'THRESHOLD' })
  assert.equal(applyDeliveryRules(base({ freeThreshold: null, subtotal: 4999, items: [{ lineTotal: 4999, freeDelivery: false }] })).finalCharge, 120)
})

test('every item flagged free delivery: free', () => {
  const r = applyDeliveryRules(base({ items: [{ lineTotal: 600, freeDelivery: true }, { lineTotal: 400, freeDelivery: true }] }))
  assert.deepEqual(r, { finalCharge: 0, free: true, reason: 'ALL_ITEMS_FREE' })
})

test('mixed cart: Math.round(charge * nonFreeSubtotal / subtotal)', () => {
  // 125 * 700 / 1000 = 87.5 -> 88
  const a = applyDeliveryRules(base({ baseCharge: 125, items: [{ lineTotal: 300, freeDelivery: true }, { lineTotal: 700, freeDelivery: false }] }))
  assert.deepEqual(a, { finalCharge: 88, free: false, reason: null })
  // 100 * 500 / 1500 = 33.33 -> 33
  const b = applyDeliveryRules(base({
    baseCharge: 100, subtotal: 1500,
    items: [{ lineTotal: 1000, freeDelivery: true }, { lineTotal: 500, freeDelivery: false }],
  }))
  assert.deepEqual(b, { finalCharge: 33, free: false, reason: null })
  // 175 * 2 lines of 450 non-free out of 1350: 175 * 900 / 1350 = 116.67 -> 117
  const c = applyDeliveryRules(base({
    baseCharge: 175, subtotal: 1350,
    items: [{ lineTotal: 450, freeDelivery: false }, { lineTotal: 450, freeDelivery: true }, { lineTotal: 450, freeDelivery: false }],
  }))
  assert.equal(c.finalCharge, 117)
})

test('subsidy comes off after proration', () => {
  // round(125 * 0.7) = 88, minus 50 = 38
  const r = applyDeliveryRules(base({
    baseCharge: 125, subsidy: 50,
    items: [{ lineTotal: 300, freeDelivery: true }, { lineTotal: 700, freeDelivery: false }],
  }))
  assert.deepEqual(r, { finalCharge: 38, free: false, reason: null })
  assert.equal(applyDeliveryRules(base({ subsidy: 20 })).finalCharge, 100)
})

test('subsidy larger than the charge: zero, never negative, and not reported as free delivery', () => {
  assert.deepEqual(applyDeliveryRules(base({ subsidy: 200 })), { finalCharge: 0, free: false, reason: null })
  assert.deepEqual(applyDeliveryRules(base({ subsidy: 120 })), { finalCharge: 0, free: false, reason: null })
})

test('Express when eligible: the flat Rs 150, ignoring threshold, free items and proration', () => {
  const overThreshold = applyDeliveryRules(base({
    express: true, expressEligible: true, baseCharge: 999, subtotal: 6000,
    items: [{ lineTotal: 6000, freeDelivery: true }],
  }))
  assert.deepEqual(overThreshold, { finalCharge: 150, free: false, reason: null })
  const mixed = applyDeliveryRules(base({
    express: true, expressEligible: true, baseCharge: 150,
    items: [{ lineTotal: 300, freeDelivery: true }, { lineTotal: 700, freeDelivery: false }],
  }))
  assert.equal(mixed.finalCharge, 150)
})

test('Express still takes the subsidy off, as the browser does (150 - 40 = 110)', () => {
  const r = applyDeliveryRules(base({ express: true, expressEligible: true, baseCharge: 150, subsidy: 40 }))
  assert.deepEqual(r, { finalCharge: 110, free: false, reason: null })
})

test('Express asked for but not eligible: the ordinary rules apply to the base charge', () => {
  const free = applyDeliveryRules(base({ express: true, expressEligible: false, subtotal: 6000, items: [{ lineTotal: 6000, freeDelivery: false }] }))
  assert.deepEqual(free, { finalCharge: 0, free: true, reason: 'THRESHOLD' })
  const paid = applyDeliveryRules(base({ express: true, expressEligible: false }))
  assert.deepEqual(paid, { finalCharge: 120, free: false, reason: null })
  // Eligible without being asked for changes nothing either.
  assert.equal(applyDeliveryRules(base({ express: false, expressEligible: true })).finalCharge, 120)
})

test('empty subtotal: factor 1, so the full charge (as the browser computes it)', () => {
  assert.deepEqual(applyDeliveryRules(base({ subtotal: 0, items: [] })), { finalCharge: 120, free: false, reason: null })
})

test('for the cheapest option the rules never fall below the order API floor', () => {
  const carts = [
    { subtotal: 1000, items: [{ lineTotal: 1000, freeDelivery: false }], subsidy: 0 },
    { subtotal: 1000, items: [{ lineTotal: 300, freeDelivery: true }, { lineTotal: 700, freeDelivery: false }], subsidy: 0 },
    { subtotal: 1500, items: [{ lineTotal: 1000, freeDelivery: true }, { lineTotal: 500, freeDelivery: false }], subsidy: 10 },
    { subtotal: 4999, items: [{ lineTotal: 4999, freeDelivery: false }], subsidy: 60 },
    { subtotal: 5000, items: [{ lineTotal: 5000, freeDelivery: false }], subsidy: 0 },
    { subtotal: 800, items: [{ lineTotal: 800, freeDelivery: true }], subsidy: 0 },
  ]
  for (const c of carts) {
    const r = applyDeliveryRules(base({ ...c, baseCharge: 50 }))
    const floor = minimumDeliveryCharge({
      subtotal: c.subtotal,
      nonFreeSubtotal: c.items.filter(i => !i.freeDelivery).reduce((s, i) => s + i.lineTotal, 0),
      freeDeliveryThreshold: 5000,
      deliverySubsidy: c.subsidy,
    })
    assert.equal(r.finalCharge, floor, JSON.stringify(c))
  }
})
