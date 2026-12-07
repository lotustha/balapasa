import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aggregatePackage, buildParcel, DEFAULT_PARCEL_SIZE } from './parcel.ts'

test('a cart package sums weight times quantity and takes the longest side on each axis', () => {
  const pkg = aggregatePackage([
    { quantity: 2, weight: 0.5, length: 20, width: 5, height: 3 },
    { quantity: 1, weight: 1.2, length: 10, width: 15, height: null },
    { quantity: 3, weight: null, length: null, width: null, height: 8 },
  ])
  assert.deepEqual(pkg, { weightKg: 2.2, lengthCm: 20, widthCm: 15, heightCm: 8 })
})

test('with no cart and no sizes the parcel is the 10x10x10 cm, 1 kg default', () => {
  assert.deepEqual(DEFAULT_PARCEL_SIZE, { weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10 })
  assert.deepEqual(buildParcel({ subtotal: 600, codAmount: 600 }), {
    weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10, quantity: 1, codAmount: 600, subtotal: 600,
  })
})

test('the cart package wins; an axis the products do not know falls back to the given size, then the default', () => {
  const p = buildParcel({
    cart: { weightKg: 3, lengthCm: 40, widthCm: 0, heightCm: 0 },
    given: { widthCm: 25 },
    quantity: 4, subtotal: 2000, codAmount: 0,
  })
  assert.deepEqual(p, { weightKg: 3, lengthCm: 40, widthCm: 25, heightCm: 10, quantity: 4, codAmount: 0, subtotal: 2000 })
})

test('given sizes that are not positive numbers are ignored', () => {
  const p = buildParcel({ given: { weightKg: -1, lengthCm: 'x', heightCm: 0 }, subtotal: 0, codAmount: 0 })
  assert.equal(p.weightKg, 1)
  assert.equal(p.lengthCm, 10)
  assert.equal(p.heightCm, 10)
})
