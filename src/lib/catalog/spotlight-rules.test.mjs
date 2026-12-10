import test from 'node:test'
import assert from 'node:assert/strict'
import { orderSpotlight } from './hero-picks-rules.ts'

// Which products the home page's spotlight banner shows (orderSpotlight in hero-picks-rules.ts).

const now = new Date('2026-12-10T06:00:00Z')
const past = new Date('2026-12-01T00:00:00Z')

const plain = (id, extra = {}) => ({
  id, price: 1000, salePrice: null, stock: 5, trackInventory: true, shopId: `shop-${id}`, images: [`/${id}.jpg`], ...extra,
})
const onSale = (id, extra = {}) => plain(id, { salePrice: 800, ...extra })
const opts = (extra = {}) => ({ now, take: 4, excludeId: null, marketplace: true, houseShopId: 'house', ...extra })
const ids = picks => picks.map(p => p.product.id)

test('featured on sale come first, then other featured, then other sales', () => {
  const out = orderSpotlight({ featured: [plain('f1'), onSale('f2')], sales: [onSale('s1')] }, opts())
  assert.deepEqual(ids(out), ['f2', 'f1', 's1'])
  assert.deepEqual(out.map(p => p.label), ['On sale', 'Featured', 'On sale'])
})

test('other sales are ordered by the saving in rupees, not by percent', () => {
  const small = onSale('small', { price: 400, salePrice: 200 })   // saves 200 (50%)
  const big = onSale('big', { price: 5000, salePrice: 4500 })     // saves 500 (10%)
  assert.deepEqual(ids(orderSpotlight({ featured: [], sales: [small, big] }, opts())), ['big', 'small'])
})

test('the deal of the day shown beside the banner is never in it', () => {
  const out = orderSpotlight({ featured: [onSale('dod')], sales: [onSale('dod'), onSale('s1')] }, opts({ excludeId: 'dod' }))
  assert.deepEqual(ids(out), ['s1'])
})

test('a sold-out product is left out unless its stock is not tracked', () => {
  const out = orderSpotlight({
    featured: [plain('gone', { stock: 0 }), plain('untracked', { stock: 0, trackInventory: false })], sales: [],
  }, opts())
  assert.deepEqual(ids(out), ['untracked'])
})

test('a product with no picture is left out', () => {
  assert.deepEqual(ids(orderSpotlight({ featured: [plain('nopic', { images: [] }), plain('ok')], sales: [] }, opts())), ['ok'])
})

test('a product featured and on sale appears once, as on sale', () => {
  const out = orderSpotlight({ featured: [onSale('x')], sales: [onSale('x')] }, opts())
  assert.deepEqual(out.map(p => [p.product.id, p.label]), [['x', 'On sale']])
})

test('a featured product whose sale has ended is featured, after featured ones on sale', () => {
  const ended = onSale('ended', { salePriceExpiresAt: past })
  const out = orderSpotlight({ featured: [ended, onSale('live')], sales: [] }, opts())
  assert.deepEqual(out.map(p => [p.product.id, p.label]), [['live', 'On sale'], ['ended', 'Featured']])
})

test('with the marketplace on, one slide per seller shop; the house shop and no shop are not limited', () => {
  const out = orderSpotlight({
    featured: [
      plain('a1', { shopId: 's1' }), plain('a2', { shopId: 's1' }),
      plain('h1', { shopId: 'house' }), plain('h2', { shopId: 'house' }),
      plain('n1', { shopId: null }), plain('n2', { shopId: null }),
    ],
    sales: [],
  }, opts({ take: 10 }))
  assert.deepEqual(ids(out), ['a1', 'h1', 'h2', 'n1', 'n2'])
})

test('with the marketplace off, one shop can fill every slide', () => {
  const six = [1, 2, 3, 4, 5, 6].map(n => plain(`p${n}`, { shopId: 'only' }))
  assert.equal(orderSpotlight({ featured: six, sales: [] }, opts({ marketplace: false })).length, 4)
})

test('take is whole slots: 0 gives none, 2.7 gives two', () => {
  const many = [plain('a'), plain('b'), plain('c')]
  assert.deepEqual(orderSpotlight({ featured: many, sales: [] }, opts({ take: 0 })), [])
  assert.equal(orderSpotlight({ featured: many, sales: [] }, opts({ take: 2.7 })).length, 2)
})
