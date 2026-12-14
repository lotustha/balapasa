import { test } from 'node:test'
import assert from 'node:assert/strict'
import { expectedCod, isBooked, codMatch, parseCarrierAmount } from './cod-match.ts'
import { codToCollect } from './booking-rules.ts'

const cod = (over = {}) => ({ paymentMethod: 'COD', advancePaid: null, total: 500, carrierTrackingId: 'T1', ...over })

test('expectedCod is the same cash codToCollect gives, for COD, part-paid and prepaid', () => {
  for (const o of [
    { paymentMethod: 'COD', advancePaid: null, total: 500 },
    { paymentMethod: 'PARTIAL_COD', advancePaid: 300, total: 1000 },
    { paymentMethod: 'ESEWA', advancePaid: null, total: 800 },
  ]) assert.equal(expectedCod(o), codToCollect(o, o.total))
})

test('isBooked: any tracking field set counts', () => {
  assert.equal(isBooked({}), false)
  assert.equal(isBooked({ carrierTrackingId: '', pndOrderId: null }), false)
  for (const k of ['carrierTrackingId', 'pathaoOrderId', 'pndOrderId', 'trackingUrl']) {
    assert.equal(isBooked({ [k]: 'x' }), true)
  }
})

test('prepaid is not_needed', () => {
  assert.equal(codMatch(cod({ paymentMethod: 'ESEWA' }), 0), 'not_needed')
})

test('COD that is not booked is not_needed', () => {
  assert.equal(codMatch(cod({ carrierTrackingId: null }), 500), 'not_needed')
})

test('COD booked with no amount read is unknown', () => {
  assert.equal(codMatch(cod(), null), 'unknown')
  assert.equal(codMatch(cod(), undefined), 'unknown')
})

test('COD amounts: equal matches, different mismatches, within 0.5 matches', () => {
  assert.equal(codMatch(cod(), 500), 'match')
  assert.equal(codMatch(cod(), 549), 'mismatch')
  assert.equal(codMatch(cod(), 500.4), 'match')
  assert.equal(codMatch(cod(), 500.6), 'mismatch')
})

test('PARTIAL_COD expects the remainder, not the total', () => {
  const o = cod({ paymentMethod: 'PARTIAL_COD', advancePaid: 300, total: 1000 })
  assert.equal(codMatch(o, 700), 'match')
  assert.equal(codMatch(o, 1000), 'mismatch')
})

test('parseCarrierAmount', () => {
  assert.equal(parseCarrierAmount('500'), 500)
  assert.equal(parseCarrierAmount('500.00'), 500)
  assert.equal(parseCarrierAmount(500), 500)
  assert.equal(parseCarrierAmount('0'), 0)
  for (const v of ['', null, undefined, 'abc', -5, '-5', NaN, {}]) assert.equal(parseCarrierAmount(v), null)
})
