import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quantityCap, slimCard } from './quantity.ts'

test('the ceiling is the stock when there is no per-customer limit', () => {
  assert.deepEqual(quantityCap({ variantStock: 7, qtyMax: 7, untracked: false }), { max: 7, reason: 'stock', text: 'Only 7 in stock' })
})

test('a sale limit below the stock is the ceiling and is named as the limit', () => {
  assert.deepEqual(quantityCap({ variantStock: 20, qtyMax: 2, untracked: false }), { max: 2, reason: 'limit', text: 'Limit 2 per customer' })
})

test('a variant with less stock than the limit stops at the stock', () => {
  // As Classic: Math.min(variantStock, qtyMax || variantStock).
  assert.deepEqual(quantityCap({ variantStock: 1, qtyMax: 3, untracked: false }), { max: 1, reason: 'stock', text: 'Only 1 in stock' })
})

test('a qtyMax of 0 falls back to the stock, as Classic does', () => {
  assert.deepEqual(quantityCap({ variantStock: 4, qtyMax: 0, untracked: false }), { max: 4, reason: 'stock', text: 'Only 4 in stock' })
})

test('untracked stock stops at the plain upper limit, worded as a per-order limit', () => {
  assert.deepEqual(quantityCap({ variantStock: 99, qtyMax: 99, untracked: true }), { max: 99, reason: 'order', text: 'Up to 99 per order' })
})

test('an untracked product on sale with a limit names the limit', () => {
  assert.deepEqual(quantityCap({ variantStock: 99, qtyMax: 5, untracked: true }), { max: 5, reason: 'limit', text: 'Limit 5 per customer' })
})

test('sold out has a ceiling of 0 and no stepper text', () => {
  assert.deepEqual(quantityCap({ variantStock: 0, qtyMax: 0, untracked: false }), { max: 0, reason: null, text: '' })
})

test('slimCard claims no stock: never sold out, and no add when the product cannot be ordered', () => {
  const slim = { id: 'a', name: 'A', slug: 'a', price: 100, salePrice: 80, images: ['/x.jpg'], rating: 4, reviewCount: 3, brand: null }
  assert.deepEqual(slimCard(slim), {
    id: 'a', name: 'A', slug: 'a', price: 100, salePrice: 80, images: ['/x.jpg'], rating: 4, reviewCount: 3, brand: null,
    stock: 0, trackInventory: false,
  })
  assert.equal(slimCard({ ...slim, canOrder: false }).canOrder, false)
  assert.equal(slimCard({ ...slim, takingOrders: false }).canOrder, false)
  assert.equal('canOrder' in slimCard({ ...slim, takingOrders: true }), false)
})

test('slimCard keeps a whole shop, drops a shop without an id, and keeps null', () => {
  const slim = { id: 'a', name: 'A', slug: 'a', price: 100, salePrice: null, images: [], rating: 0, reviewCount: 0 }
  const shop = { id: 's1', name: 'S', slug: 's', logo: null, accent: 'teal' }
  assert.deepEqual(slimCard({ ...slim, shop }).shop, shop)
  assert.equal('shop' in slimCard({ ...slim, shop: { name: 'S', slug: 's' } }), false)
  assert.equal(slimCard({ ...slim, shop: null }).shop, null)
  assert.equal('shop' in slimCard(slim), false)
})
