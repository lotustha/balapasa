import test from 'node:test'
import assert from 'node:assert/strict'
import { heroSaleLive, orderHeroPicks } from './hero-picks-rules.ts'

// The banner hero's product order (src/lib/catalog/hero-picks-rules.ts).

const now = new Date('2026-12-08T06:00:00Z')
const past = new Date('2026-12-01T00:00:00Z')
const future = new Date('2026-12-20T00:00:00Z')

const plain = (id, extra = {}) => ({ id, price: 1000, salePrice: null, stock: 5, trackInventory: true, ...extra })
const onSale = (id, extra = {}) => plain(id, { salePrice: 800, ...extra })
const ids = list => list.map(p => p.id)

test('the deal of the day leads, then live sales, then popular products', () => {
  const picks = orderHeroPicks({
    deal: onSale('deal'),
    sales: [onSale('s1'), onSale('s2')],
    popular: [plain('p1'), plain('p2')],
  }, { now, take: 6 })
  assert.deepEqual(ids(picks), ['deal', 's1', 's2', 'p1', 'p2'])
})

test('an expired sale is not treated as a sale', () => {
  const expired = onSale('old', { salePriceExpiresAt: past })
  // Not as a sale, and not as the deal of the day either.
  assert.deepEqual(ids(orderHeroPicks({ deal: expired, sales: [expired, onSale('s1')], popular: [plain('p1')] }, { now, take: 6 })), ['s1', 'p1'])
  // It can still be shown where it is simply popular: after the live sales.
  assert.deepEqual(ids(orderHeroPicks({ sales: [expired, onSale('s1')], popular: [plain('p1'), expired] }, { now, take: 6 })), ['s1', 'p1', 'old'])
})

test('a sale that has not started, or is not a lower price, is not a sale', () => {
  assert.equal(heroSaleLive(onSale('a', { salePriceStartsAt: future }), now), false)
  assert.equal(heroSaleLive(plain('b', { salePrice: 1000 }), now), false)
  assert.equal(heroSaleLive(plain('c'), now), false)
  assert.equal(heroSaleLive(onSale('d', { salePriceStartsAt: past, salePriceExpiresAt: future }), now), true)
  // Dates sent as text (a cached answer) are read the same way.
  assert.equal(heroSaleLive(onSale('e', { salePriceExpiresAt: past.toISOString() }), now), false)
  assert.equal(heroSaleLive(onSale('f', { salePriceExpiresAt: future.toISOString() }), now), true)
})

test('a product is shown once', () => {
  const deal = onSale('deal')
  const picks = orderHeroPicks({
    deal,
    sales: [deal, onSale('s1'), onSale('s1')],
    popular: [onSale('s1'), plain('p1'), deal, plain('p1')],
  }, { now, take: 6 })
  assert.deepEqual(ids(picks), ['deal', 's1', 'p1'])
})

test('the list stops at the number asked for', () => {
  const picks = orderHeroPicks({
    deal: onSale('deal'),
    sales: [onSale('s1'), onSale('s2'), onSale('s3')],
    popular: [plain('p1'), plain('p2'), plain('p3')],
  }, { now, take: 4 })
  assert.deepEqual(ids(picks), ['deal', 's1', 's2', 's3'])
})

test('fewer than asked for returns what there is', () => {
  assert.deepEqual(ids(orderHeroPicks({ deal: null, sales: [onSale('s1')], popular: [plain('p1')] }, { now, take: 6 })), ['s1', 'p1'])
})

test('nothing in, nothing out', () => {
  assert.deepEqual(orderHeroPicks({ deal: null, sales: [], popular: [] }, { now, take: 6 }), [])
  assert.deepEqual(orderHeroPicks({}, { now, take: 6 }), [])
  assert.deepEqual(orderHeroPicks({ deal: onSale('deal'), popular: [plain('p1')] }, { now, take: 0 }), [])
})

test('a sold-out product is never shown, unless its stock is not tracked', () => {
  const picks = orderHeroPicks({
    deal: onSale('deal', { stock: 0 }),
    sales: [onSale('s1', { stock: 0, trackInventory: false }), onSale('s2', { stock: 0 })],
    popular: [plain('p1', { stock: 0 }), plain('p2')],
  }, { now, take: 6 })
  assert.deepEqual(ids(picks), ['s1', 'p2'])
})
