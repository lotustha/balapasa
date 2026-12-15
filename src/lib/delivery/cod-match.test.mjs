import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isBooked, codMatch, parseCarrierAmount, pndParcelId, currentPndParcelId, checkCarrierCod } from './cod-match.ts'
import { BOOKING_CASES } from './booking-cases.fixture.mjs'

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
  assert.equal(parseCarrierAmount(' 500 '), 500)
  assert.equal(parseCarrierAmount('0.00'), 0)
  assert.equal(parseCarrierAmount('1,200'), null)
  for (const v of ['', null, undefined, 'abc', -5, '-5', NaN, {}]) assert.equal(parseCarrierAmount(v), null)
})

test('pndParcelId prefers carrierTrackingId, falls back to pndOrderId', () => {
  assert.equal(pndParcelId({ carrierTrackingId: 'A', pndOrderId: 'B' }), 'A')
  assert.equal(pndParcelId({ carrierTrackingId: null, pndOrderId: 'B' }), 'B')
  assert.equal(pndParcelId({ carrierTrackingId: '', pndOrderId: null }), null)
})

// checkCarrierCod with a stubbed reader and store: what is called, what is returned.
const harness = (got) => {
  const calls = { read: 0, store: [] }
  return {
    calls,
    read: async () => { calls.read++; return got },
    store: async (id, n) => { calls.store.push([id, n]); return new Date('2026-12-14T00:00:00Z') },
  }
}
const full = (over = {}) => ({ id: 'o1', ...cod(), carrierCod: null, carrierCodCheckedAt: null, ...over })

test('check: unbooked COD is not_needed and the courier is not asked', async () => {
  const h = harness(500)
  const r = await checkCarrierCod(full({ carrierTrackingId: null }), 500, h.read, h.store)
  assert.equal(r.state, 'not_needed'); assert.equal(h.calls.read, 0); assert.deepEqual(h.calls.store, [])
})

test('check: booked COD, nothing read is unknown, nothing stored, stored amount kept', async () => {
  const h = harness(null)
  const t = new Date('2026-12-01T00:00:00Z')
  const r = await checkCarrierCod(full({ carrierCod: 549, carrierCodCheckedAt: t }), 500, h.read, h.store)
  assert.equal(r.state, 'unknown'); assert.equal(r.carrierCod, 549); assert.equal(r.checkedAt, t)
  assert.equal(h.calls.read, 1); assert.deepEqual(h.calls.store, [])
})

test('check: prepaid booked is not_needed and the courier is not asked', async () => {
  const h = harness(0)
  const r = await checkCarrierCod(full({ paymentMethod: 'ESEWA' }), 0, h.read, h.store)
  assert.equal(r.state, 'not_needed'); assert.equal(h.calls.read, 0); assert.deepEqual(h.calls.store, [])
})

test('check: booked COD 500 against 549 is a mismatch and 549 is stored', async () => {
  const h = harness(549)
  const r = await checkCarrierCod(full(), 500, h.read, h.store)
  assert.equal(r.state, 'mismatch'); assert.equal(r.carrierCod, 549); assert.equal(r.expected, 500)
  assert.deepEqual(h.calls.store, [['o1', 549]]); assert.ok(r.checkedAt)
})

test('check: a failing store still answers with what was read', async () => {
  let err = null
  const r = await checkCarrierCod(full(), 500, async () => 500, async () => { throw new Error('db') }, e => { err = e })
  assert.equal(r.state, 'match'); assert.equal(r.checkedAt, null); assert.ok(err)
})


test('currentPndParcelId: only while the current booking is that Pick & Drop parcel', () => {
  for (const [name, order, want] of BOOKING_CASES) assert.equal(currentPndParcelId(order), want, name)
})
