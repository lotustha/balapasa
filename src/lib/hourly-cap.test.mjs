import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HourlyCap } from './hourly-cap.ts'

test('allows up to the limit per window, then refuses until the window ends', () => {
  const cap = new HourlyCap(3, 1000)
  assert.deepEqual([cap.take(0), cap.take(10), cap.take(20), cap.take(30)], [true, true, true, false])
  assert.equal(cap.take(999), false)
  assert.equal(cap.take(1000), true, 'a new window starts')
  assert.equal(cap.take(1001), true)
})

test('a refused use is not counted', () => {
  const cap = new HourlyCap(1, 1000)
  assert.equal(cap.take(0), true)
  for (let i = 0; i < 5; i++) assert.equal(cap.take(500), false)
  assert.equal(cap.take(1000), true)
  assert.equal(cap.take(1500), false)
})
