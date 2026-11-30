import test from 'node:test'
import assert from 'node:assert/strict'
import { statusView, ORDER_STEPS } from './order-status.ts'

test('the four steps are Placed, Confirmed, Shipped, Delivered', () => {
  assert.deepEqual([...ORDER_STEPS], ['Placed', 'Confirmed', 'Shipped', 'Delivered'])
})

test('each known status has its word, its icon and its step', () => {
  assert.deepEqual(statusView('PENDING'), { label: 'Pending', icon: 'clock', step: 0 })
  assert.deepEqual(statusView('CONFIRMED'), { label: 'Confirmed', icon: 'check', step: 1 })
  assert.deepEqual(statusView('SHIPPED'), { label: 'Shipped', icon: 'truck', step: 2 })
  assert.deepEqual(statusView('DELIVERED'), { label: 'Delivered', icon: 'home', step: 3 })
})

test('processing is the Confirmed step', () => {
  assert.deepEqual(statusView('PROCESSING'), { label: 'Processing', icon: 'package', step: 1 })
})

test('a cancelled order has a word and no step', () => {
  assert.deepEqual(statusView('CANCELLED'), { label: 'Cancelled', icon: 'x', step: null })
})

test('a status nobody knows is shown as it is, with no step', () => {
  assert.deepEqual(statusView('ON_HOLD'), { label: 'ON_HOLD', icon: 'clock', step: null })
  assert.equal(statusView('').step, null)
  // Names of the object's own prototype are not statuses.
  assert.deepEqual(statusView('toString'), { label: 'toString', icon: 'clock', step: null })
  assert.deepEqual(statusView('__proto__'), { label: '__proto__', icon: 'clock', step: null })
})
