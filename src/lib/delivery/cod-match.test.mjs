import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isBooked, codMatch, parseCarrierAmount } from './cod-match.ts'

const cod = (over = {}) => ({ paymentMethod: 'COD', advancePaid: null, total: 500, carrierTrackingId: 'T1', ...over })

test('isBooked: any tracking field set counts', () => {
  assert.equal(isBooked({}), false)
  assert.equal(isBooked({ carrierTrackingId: '', pndOrderId: null }), false)
  for (const k of ['carrierTrackingId', 'pathaoOrderId', 'pndOrderId', 'trackingUrl']) {
    assert.equal(isBooked({ [k]: 'x' }), true)
  }
})

test('prepaid is not_needed', () => {
  assert.equal(codMatch(cod({ paymentMethod: 'ESEWA' }), 0, 0), 'not_needed')
})

test('COD that is not booked is not_needed', () => {
  assert.equal(codMatch(cod({ carrierTrackingId: null }), 500, 500), 'not_needed')
})

test('COD booked with no amount read is unknown', () => {
  assert.equal(codMatch(cod(), 500, null), 'unknown')
  assert.equal(codMatch(cod(), 500, undefined), 'unknown')
})

test('COD amounts: equal matches, different mismatches, within 0.5 matches', () => {
  assert.equal(codMatch(cod(), 500, 500), 'match')
  assert.equal(codMatch(cod(), 500, 549), 'mismatch')
  assert.equal(codMatch(cod(), 500, 500.4), 'match')
  assert.equal(codMatch(cod(), 500, 500.6), 'mismatch')
})

test('PARTIAL_COD expects the remainder, not the total', () => {
  const o = cod({ paymentMethod: 'PARTIAL_COD', advancePaid: 300, total: 1000 })
  assert.equal(codMatch(o, 700, 700), 'match')
  assert.equal(codMatch(o, 700, 1000), 'mismatch')
})

test('parseCarrierAmount', () => {
  assert.equal(parseCarrierAmount('500'), 500)
  assert.equal(parseCarrierAmount('500.00'), 500)
  assert.equal(parseCarrierAmount(500), 500)
  assert.equal(parseCarrierAmount('0'), 0)
  for (const v of ['', null, undefined, 'abc', -5, '-5', NaN, {}]) assert.equal(parseCarrierAmount(v), null)
})
