import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { hashItems } from './quote-token.ts'
import { orderLinesForHash, readOrderQuote } from './order-quote.ts'
import { quoteItems, quoteKey } from './quick-form.ts'
import { cartHash } from '../vendor-orders/split.ts'

// Store offers put an offer id on a cart line. The three cart fingerprints take it in only when a
// line has one: a quote token issued before offers, a stored seller-checkout hash and the Flutter
// apps (which never send one) must hash exactly as they did. The literals below were printed by
// the code as it was before offers (commit c400649) and are pinned here.

const sha = s => createHash('sha256').update(s, 'utf8').digest('hex')
const quoteCart = [{ productId: 'p-FAKE-1', variantId: 'v-FAKE-1', quantity: 2 }, { productId: 'p-FAKE-2', quantity: 1 }]
const orderCart = [{ id: 'p-FAKE-1', variantId: 'v-FAKE-1', quantity: 2 }, { id: 'p-FAKE-2', quantity: 1 }]

test('hashItems: a cart with no offer hashes exactly as before offers', () => {
  assert.equal(hashItems(quoteCart), 't2mg0B7ZS-Zl_MJB8i6siEBdi_w64t63Bymcz3pdzjE')
  // An empty or null offerId is no offer.
  assert.equal(hashItems(quoteCart.map(l => ({ ...l, offerId: null }))), 't2mg0B7ZS-Zl_MJB8i6siEBdi_w64t63Bymcz3pdzjE')
  assert.equal(hashItems(quoteCart.map(l => ({ ...l, offerId: '' }))), 't2mg0B7ZS-Zl_MJB8i6siEBdi_w64t63Bymcz3pdzjE')
})

test('hashItems: an offer changes the hash, and which offer matters', () => {
  const a = hashItems([{ ...quoteCart[0], offerId: 'off-FAKE-1' }, quoteCart[1]])
  const b = hashItems([{ ...quoteCart[0], offerId: 'off-FAKE-2' }, quoteCart[1]])
  assert.notEqual(a, 't2mg0B7ZS-Zl_MJB8i6siEBdi_w64t63Bymcz3pdzjE')
  assert.notEqual(a, b)
  // Still the same whatever the order of the lines.
  assert.equal(a, hashItems([quoteCart[1], { ...quoteCart[0], offerId: 'off-FAKE-1' }]))
})

test('cartHash: a cart with no offer hashes exactly as before offers', () => {
  assert.equal(cartHash(orderCart, '9800000000', sha), '8c0e2fe73221053fc0540e17c73ca52e0e82dcf4021b98f11577daf15b0c0ae6')
  assert.equal(cartHash(orderCart.map(l => ({ ...l, offerId: null })), '9800000000', sha), '8c0e2fe73221053fc0540e17c73ca52e0e82dcf4021b98f11577daf15b0c0ae6')
  assert.notEqual(cartHash([{ ...orderCart[0], offerId: 'off-FAKE-1' }, orderCart[1]], '9800000000', sha), '8c0e2fe73221053fc0540e17c73ca52e0e82dcf4021b98f11577daf15b0c0ae6')
})

test('orderLinesForHash: the three keys it always had, the offer only when there is one', () => {
  assert.deepEqual(orderLinesForHash([{ ...orderCart[0], price: 5 }, orderCart[1]]), [
    { productId: 'p-FAKE-1', variantId: 'v-FAKE-1', quantity: 2 },
    { productId: 'p-FAKE-2', variantId: null, quantity: 1 },
  ])
  assert.deepEqual(orderLinesForHash([{ id: 'p-FAKE-1', quantity: 1, offerId: 'off-FAKE-1' }, { id: 'p-FAKE-2', quantity: 1, offerId: '' }]), [
    { productId: 'p-FAKE-1', variantId: null, quantity: 1, offerId: 'off-FAKE-1' },
    { productId: 'p-FAKE-2', variantId: null, quantity: 1 },
  ])
})

test('quoteItems and quoteKey: unchanged for a cart with no offer', () => {
  assert.deepEqual(quoteItems(orderCart), [
    { productId: 'p-FAKE-1', variantId: 'v-FAKE-1', quantity: 2 },
    { productId: 'p-FAKE-2', variantId: null, quantity: 1 },
  ])
  const plain = quoteItems(orderCart)
  const withNull = quoteItems(orderCart.map(l => ({ ...l, offerId: null })))
  assert.equal(quoteKey({ phone: '9800000000', address: 'FAKE tole', items: plain }), quoteKey({ phone: '9800000000', address: 'FAKE tole', items: withNull }))
  const offered = quoteItems([{ ...orderCart[0], offerId: 'off-FAKE-1' }, orderCart[1]])
  assert.deepEqual(offered[0], { productId: 'p-FAKE-1', variantId: 'v-FAKE-1', quantity: 2, offerId: 'off-FAKE-1' })
  assert.notEqual(quoteKey({ phone: '9800000000', address: 'FAKE tole', items: plain }), quoteKey({ phone: '9800000000', address: 'FAKE tole', items: offered }))
})

test('a quote made for an offer line is honoured by the same order, refused without the offer', () => {
  const dest = { text: 'FAKE tole', inValley: true }
  const quoted = quoteItems([{ ...orderCart[0], offerId: 'off-FAKE-1' }, orderCart[1]])
  const payload = { itemsHash: hashItems(quoted), optionId: 'pnd-standard', dest }
  const deps = { verify: () => ({ ok: true, payload }), hashItems, expressOpen: () => true }
  assert.equal(readOrderQuote('t', [{ ...orderCart[0], offerId: 'off-FAKE-1' }, orderCart[1]], deps).ok, true)
  // The same cart bought from the product's own shop is another cart: delivery is asked again.
  assert.equal(readOrderQuote('t', orderCart, deps).ok, false)
  assert.equal(readOrderQuote('t', [{ ...orderCart[0], offerId: 'off-FAKE-2' }, orderCart[1]], deps).ok, false)
})
