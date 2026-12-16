import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planAdjustment, STOCK_BELOW_ZERO } from './inventory-adjust.ts'

test('a manual adjustment honours the sign', () => {
  assert.deepEqual(planAdjustment('ADJUSTMENT', -3, 10), { ok: true, delta: -3, newStock: 7 })
  assert.deepEqual(planAdjustment('ADJUSTMENT', 4, 10), { ok: true, delta: 4, newStock: 14 })
  assert.deepEqual(planAdjustment('ADJUSTMENT', -10, 10), { ok: true, delta: -10, newStock: 0 })
})

test('a manual decrease below 0 is refused', () => {
  assert.deepEqual(planAdjustment('ADJUSTMENT', -11, 10), { ok: false, error: STOCK_BELOW_ZERO })
  assert.equal(STOCK_BELOW_ZERO, "Stock can't go below 0.")
})

test('other types keep their behaviour', () => {
  assert.deepEqual(planAdjustment('PURCHASE', -5, 10), { ok: true, delta: 5, newStock: 15 })
  assert.deepEqual(planAdjustment('RETURN', 2, 10), { ok: true, delta: 2, newStock: 12 })
  assert.deepEqual(planAdjustment('DAMAGE', 3, 10), { ok: true, delta: -3, newStock: 7 })
  assert.deepEqual(planAdjustment('DAMAGE', 30, 10), { ok: true, delta: -30, newStock: 0 })
})

test('bad input is refused', () => {
  assert.equal(planAdjustment('SALE', 1, 10).ok, false)
  assert.equal(planAdjustment('ADJUSTMENT', 1.5, 10).ok, false)
  assert.equal(planAdjustment('ADJUSTMENT', 'x', 10).ok, false)
})
