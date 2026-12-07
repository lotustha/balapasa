import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hsnCharge } from './hsn-charge.ts'

test('up to 2 kg the base price; above it base x kg / 2 rounded up, kg rounded up', () => {
  assert.equal(hsnCharge(75, 0.3), 75)
  assert.equal(hsnCharge(75, 2), 75)
  assert.equal(hsnCharge(75, 2.1), 113)
  assert.equal(hsnCharge(75, 5), 188)
  assert.equal(hsnCharge(150, 3), 225)
  assert.equal(hsnCharge(150, 10), 750)
  assert.equal(hsnCharge(150, 25), 1875)
})

test('an unknown weight (0) is charged as 1 kg; above 25 kg Hello Service is not offered', () => {
  assert.equal(hsnCharge(75, 0), 75)
  assert.equal(hsnCharge(150, 25.5), null)
})
