import { test } from 'node:test'
import assert from 'node:assert/strict'
import { recalcOrder, orderClosed, ORDER_CLOSED, parseItemEdit, ITEM_QTY, ITEM_PRICE } from './order-recalc.ts'
import { codToCollect } from './delivery/booking-rules.ts'

const base = { subtotalPaisa: 0, deliveryPaisa: 0, couponPaisa: 0, autoPaisa: 0, giftCardPaisa: 0, creditUsedPaisa: 0 }

test('no discount: total = subtotal + delivery', () => {
  const r = recalcOrder({ ...base, subtotalPaisa: 150000, deliveryPaisa: 10000 })
  assert.equal(r.totalPaisa, 160000)
  assert.equal(r.discountPaisa, 0)
  assert.equal(r.creditReturnedPaisa, 0)
})

test('discounts stay as fixed amounts', () => {
  const r = recalcOrder({ ...base, subtotalPaisa: 200000, deliveryPaisa: 10000, couponPaisa: 20000, autoPaisa: 5000 })
  assert.equal(r.discountPaisa, 25000)
  assert.equal(r.totalPaisa, 185000)
})

test('a discount bigger than the new subtotal is capped at it (coupon first)', () => {
  const r = recalcOrder({ ...base, subtotalPaisa: 30000, deliveryPaisa: 10000, couponPaisa: 20000, autoPaisa: 15000 })
  assert.equal(r.couponPaisa, 20000)
  assert.equal(r.autoPaisa, 10000)
  assert.equal(r.discountPaisa, 30000)
  assert.equal(r.totalPaisa, 10000) // delivery still charged
})

test('store credit no longer needed is returned', () => {
  // Was: 1000 + 100 delivery − 500 credit. Now the items are worth 200.
  const r = recalcOrder({ ...base, subtotalPaisa: 20000, deliveryPaisa: 10000, creditUsedPaisa: 50000 })
  assert.equal(r.creditPaisa, 30000)
  assert.equal(r.creditReturnedPaisa, 20000)
  assert.equal(r.totalPaisa, 0)
})

test('store credit is capped after discounts and the gift card', () => {
  const r = recalcOrder({ subtotalPaisa: 50000, deliveryPaisa: 10000, couponPaisa: 10000, autoPaisa: 0, giftCardPaisa: 20000, creditUsedPaisa: 40000 })
  assert.equal(r.giftCardPaisa, 20000)
  assert.equal(r.creditPaisa, 30000)
  assert.equal(r.creditReturnedPaisa, 10000)
  assert.equal(r.totalPaisa, 0)
})

test('store credit fully kept when the order grows', () => {
  const r = recalcOrder({ ...base, subtotalPaisa: 300000, deliveryPaisa: 10000, creditUsedPaisa: 50000 })
  assert.equal(r.creditPaisa, 50000)
  assert.equal(r.creditReturnedPaisa, 0)
  assert.equal(r.totalPaisa, 260000)
})

test('delivery only: every item removed', () => {
  const r = recalcOrder({ ...base, deliveryPaisa: 10000, couponPaisa: 5000, autoPaisa: 2000, creditUsedPaisa: 3000 })
  assert.equal(r.discountPaisa, 0)
  assert.equal(r.creditPaisa, 3000)
  assert.equal(r.creditReturnedPaisa, 0)
  assert.equal(r.totalPaisa, 7000)
})

test('the total is never below 0 and bad input counts as 0', () => {
  const r = recalcOrder({ ...base, subtotalPaisa: NaN, deliveryPaisa: -5, couponPaisa: 100 })
  assert.equal(r.totalPaisa, 0)
  assert.equal(r.discountPaisa, 0)
})

test('delivered, cancelled and refunded orders are closed', () => {
  assert.equal(orderClosed({ status: 'DELIVERED' }), true)
  assert.equal(orderClosed({ status: 'CANCELLED' }), true)
  assert.equal(orderClosed({ status: 'SHIPPED', paymentStatus: 'REFUNDED' }), true)
  for (const s of ['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED']) assert.equal(orderClosed({ status: s, paymentStatus: 'PAID' }), false)
  assert.equal(ORDER_CLOSED, 'This order is already delivered or cancelled.')
})

test('item edits: quantities are whole numbers of at least 1', () => {
  assert.deepEqual(parseItemEdit({ action: 'add', productId: 'p', quantity: 0 }), { error: ITEM_QTY })
  assert.deepEqual(parseItemEdit({ action: 'add', productId: 'p', quantity: 1.5 }), { error: ITEM_QTY })
  assert.deepEqual(parseItemEdit({ action: 'update', itemId: 'i', quantity: 0 }), { error: ITEM_QTY })
  assert.deepEqual(parseItemEdit({ action: 'update', itemId: 'i', quantity: -2 }), { error: ITEM_QTY })
  assert.deepEqual(parseItemEdit({ action: 'update', itemId: 'i', quantity: '3' }), { error: ITEM_QTY })
  assert.deepEqual(parseItemEdit({ action: 'update', itemId: 'i', quantity: 3 }), { action: 'update', itemId: 'i', quantity: 3, pricePaisa: null })
})

test('item edits: add ignores a client price; update keeps the stored price unless one is sent, and it must be > 0', () => {
  assert.deepEqual(parseItemEdit({ action: 'add', productId: 'p', name: 'x', price: 1, quantity: 2, image: '/a.webp' }),
    { action: 'add', productId: 'p', quantity: 2, image: '/a.webp' })
  assert.deepEqual(parseItemEdit({ action: 'update', itemId: 'i', price: 199.99 }), { action: 'update', itemId: 'i', quantity: null, pricePaisa: 19999 })
  assert.deepEqual(parseItemEdit({ action: 'update', itemId: 'i', quantity: 1, price: 0 }), { error: ITEM_PRICE })
  assert.deepEqual(parseItemEdit({ action: 'update', itemId: 'i', price: -5 }), { error: ITEM_PRICE })
  assert.deepEqual(parseItemEdit({ action: 'update', itemId: 'i' }), { error: 'Send a quantity or a price' })
  assert.deepEqual(parseItemEdit({ action: 'remove', itemId: 'i' }), { action: 'remove', itemId: 'i' })
  assert.deepEqual(parseItemEdit({ action: 'remove' }), { error: 'itemId required' })
  assert.deepEqual(parseItemEdit({ action: 'nope' }), { error: 'Invalid action' })
})

test('cash to collect before and after an edit (COD, PARTIAL_COD, prepaid)', () => {
  assert.equal(codToCollect({ paymentMethod: 'COD', advancePaid: null }, 1600), 1600)
  assert.equal(codToCollect({ paymentMethod: 'PARTIAL_COD', advancePaid: 500 }, 1600), 1100)
  assert.equal(codToCollect({ paymentMethod: 'PARTIAL_COD', advancePaid: 500 }, 300), 0)
  assert.equal(codToCollect({ paymentMethod: 'ESEWA', advancePaid: null }, 1600), 0)
})
