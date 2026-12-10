import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeBogoDiscount, computeAutoDiscounts } from './discounts.ts'

const rule = (o = {}) => ({ id: 'b1', type: 'BUY_X_GET_Y', minOrder: 0, isActive: true, label: 'Buy 2 get 1', buyQty: 2, getQty: 1, productIds: ['p1', 'p2'], ...o })

test('buy 2 get 1: the cheapest of each group of three is free', () => {
  assert.equal(computeBogoDiscount([rule()], [{ id: 'p1', price: 500, quantity: 3 }]), 500)
  assert.equal(computeBogoDiscount([rule()], [{ id: 'p1', price: 500, quantity: 2 }, { id: 'p2', price: 300, quantity: 1 }]), 300)
  // six units: two groups, the two cheapest free
  assert.equal(computeBogoDiscount([rule()], [{ id: 'p1', price: 900, quantity: 3 }, { id: 'p2', price: 100, quantity: 3 }]), 200)
})

test('not enough units, other products, an inactive rule: nothing', () => {
  assert.equal(computeBogoDiscount([rule()], [{ id: 'p1', price: 500, quantity: 2 }]), 0)
  assert.equal(computeBogoDiscount([rule()], [{ id: 'other', price: 500, quantity: 9 }]), 0)
  assert.equal(computeBogoDiscount([rule({ isActive: false })], [{ id: 'p1', price: 500, quantity: 3 }]), 0)
  assert.equal(computeBogoDiscount([rule({ productIds: [] })], [{ id: 'p1', price: 500, quantity: 3 }]), 0)
})

test('a unit counts for one rule only', () => {
  const two = [rule(), rule({ id: 'b2', buyQty: 1, getQty: 1 })]
  assert.equal(computeBogoDiscount(two, [{ id: 'p1', price: 100, quantity: 3 }]), 100)
})

test('a bad rule (zero or fractional quantities) is ignored', () => {
  assert.equal(computeBogoDiscount([rule({ buyQty: 0 })], [{ id: 'p1', price: 100, quantity: 5 }]), 0)
  assert.equal(computeBogoDiscount([rule({ getQty: 1.5 })], [{ id: 'p1', price: 100, quantity: 5 }]), 0)
})

test('the order-discount and delivery rules ignore buy-x-get-y rules', () => {
  assert.deepEqual(computeAutoDiscounts([rule()], 10000), { deliverySubsidy: 0, orderDiscount: 0 })
})

test('variants of one product keep their own prices', () => {
  // the 200 variant x1 and the 900 variant x2: three units, the 200 one free
  assert.equal(computeBogoDiscount([rule()], [{ id: 'p1', price: 900, quantity: 2 }, { id: 'p1', price: 200, quantity: 1 }]), 200)
})
