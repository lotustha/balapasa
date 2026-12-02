import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BPS_MAX, parseBps, rateFor, lineCommission, orderCommission, dueChanges, ratesAfter, pendingDecision } from './commission.ts'

const rates = (over = {}) => ({ defaultBps: 500, vendorBps: null, categoryBps: { 'cat-800': 800 }, ...over })
const order = [
  { productId: 'p1', categoryId: 'cat-none', price: 1499, quantity: 1 },
  { productId: 'p2', categoryId: 'cat-800', price: 250, quantity: 2 },
]

test('Rs 1,499 at 500 and two of Rs 250 at 800 make 11495 paisa', () => {
  const c = orderCommission(order, rates())
  assert.equal(c.commissionPaisa, 11495)
  assert.deepEqual(c.detail.map(d => [d.bps, d.basePaisa, d.commissionPaisa]), [[500, 149900, 7495], [800, 50000, 4000]])
})

test('the same order under a vendor override of 300 makes 5997 paisa', () => {
  const c = orderCommission(order, rates({ vendorBps: 300 }))
  assert.equal(c.commissionPaisa, 5997)
  assert.deepEqual(c.detail.map(d => d.commissionPaisa), [4497, 1500])
})

test('Rs 999 at 550 rounds 5494.5 up to 5495', () => {
  assert.equal(lineCommission(99900, 550), 5495)
  assert.equal(orderCommission([{ productId: 'p', categoryId: null, price: 999, quantity: 1 }], rates({ defaultBps: 550 })).commissionPaisa, 5495)
})

test('a vendor override replaces a category rate', () => {
  assert.equal(rateFor('cat-800', rates({ vendorBps: 300 })), 300)
  assert.equal(rateFor('cat-800', rates({ vendorBps: 0 })), 0)
})

test('a category rate replaces the default', () => {
  assert.equal(rateFor('cat-800', rates()), 800)
  assert.equal(rateFor('cat-zero', rates({ categoryBps: { 'cat-zero': 0 } })), 0)
})

test('a product with no category takes the default', () => {
  assert.equal(rateFor(null, rates()), 500)
  assert.equal(rateFor('cat-unknown', rates()), 500)
})

test('a rate of 0 gives a commission of 0 and a detail row', () => {
  const c = orderCommission([{ productId: 'p', categoryId: null, price: 1200, quantity: 3 }], rates({ defaultBps: 0 }))
  assert.equal(c.commissionPaisa, 0)
  assert.equal(c.basePaisa, 360000)
  assert.deepEqual(c.detail, [{ productId: 'p', categoryId: null, bps: 0, basePaisa: 360000, commissionPaisa: 0 }])
})

test('the base is the items and has no delivery charge in it', () => {
  const c = orderCommission(order, rates())
  assert.equal(c.basePaisa, 149900 + 50000)
  assert.equal(c.basePaisa, c.detail.reduce((s, d) => s + d.basePaisa, 0))
  assert.equal(orderCommission([], rates()).basePaisa, 0)
})

test('5.5 percent is 550 basis points and 5.55 is refused', () => {
  assert.deepEqual(parseBps(5.5), { bps: 550 })
  assert.deepEqual(parseBps('5.5'), { bps: 550 })
  assert.deepEqual(parseBps(5), { bps: 500 })
  assert.deepEqual(parseBps('5'), { bps: 500 })
  assert.deepEqual(parseBps(0), { bps: 0 })
  assert.deepEqual(parseBps(' 7 '), { bps: 700 })
  for (const bad of [5.55, '5.55', '', '  ', null, undefined, 'five', -1, '-1', NaN, Infinity, '5%', true, {}]) {
    assert.ok('error' in parseBps(bad), String(bad))
  }
})

test('60 percent is refused', () => {
  assert.ok('error' in parseBps(60))
  assert.ok('error' in parseBps('50.1'))
  assert.deepEqual(parseBps(50), { bps: BPS_MAX })
  assert.deepEqual(parseBps(60), { error: 'Enter a rate between 0 and 50 percent' })
})

test('an increase with a future date does not apply to an order placed today', () => {
  const now = new Date('2026-12-02T06:00:00Z')
  const stored = rates()
  const changes = [
    { scope: 'DEFAULT', scopeId: null, newBps: 600, effectiveAt: new Date('2026-12-08T18:15:00Z'), appliedAt: null },
    { scope: 'CATEGORY', scopeId: 'cat-800', newBps: 900, effectiveAt: new Date('2026-12-08T18:15:00Z'), appliedAt: null },
    { scope: 'VENDOR', scopeId: 'v1', newBps: 100, effectiveAt: new Date('2026-12-01T00:00:00Z'), appliedAt: new Date('2026-12-01T00:00:00Z') },
  ]
  // Nothing pending is due today, so the rates in force (and the frozen commission) are the stored ones.
  assert.deepEqual(dueChanges(changes, now), [])
  assert.deepEqual(ratesAfter(stored, dueChanges(changes, now), 'v1'), stored)
  assert.equal(orderCommission(order, ratesAfter(stored, dueChanges(changes, now), 'v1')).commissionPaisa, 11495)
  // On its day it is due, and an order placed then freezes the new rates.
  const later = new Date('2026-12-08T18:15:00Z')
  assert.equal(dueChanges(changes, later).length, 2)
  const after = ratesAfter(stored, dueChanges(changes, later), 'v1')
  assert.deepEqual(after, { defaultBps: 600, vendorBps: null, categoryBps: { 'cat-800': 900 } })
  assert.equal(orderCommission(order, after).commissionPaisa, 8994 + 4500)
  // Taking a category rate away, and a vendor's own override.
  assert.deepEqual(ratesAfter(stored, [{ scope: 'CATEGORY', scopeId: 'cat-800', newBps: null }], 'v1').categoryBps, {})
  assert.equal(ratesAfter(stored, [{ scope: 'VENDOR', scopeId: 'v1', newBps: 300 }], 'v1').vendorBps, 300)
  assert.equal(ratesAfter(stored, [{ scope: 'VENDOR', scopeId: 'v2', newBps: 300 }], 'v1').vendorBps, null)
})

test('saving the value in force withdraws a change still waiting for its day', () => {
  // The default is 5%; 8% is waiting. Saving 5% again takes the 8% back.
  assert.equal(pendingDecision(500, 500, true), 'withdraw')
  assert.equal(pendingDecision(500, 500, false), 'same')
  assert.equal(pendingDecision(800, 500, true), 'change')
  assert.equal(pendingDecision(800, 500, false), 'change')
  // A vendor's or a category's own rate taken away: null is a value like any other.
  assert.equal(pendingDecision(null, null, true), 'withdraw')
  assert.equal(pendingDecision(null, null, false), 'same')
  assert.equal(pendingDecision(null, 300, false), 'change')
  // The floor and the other settings are compared as stored text.
  assert.equal(pendingDecision('500', '500', true), 'withdraw')
})
