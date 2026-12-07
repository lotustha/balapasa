import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chargeDifference, codChargeChangeWarning } from './hsn-order-view.ts'

test('chargeDifference: same, different, and unknown figures', () => {
  assert.deepEqual(chargeDifference(75, 75), { differs: false, text: null })
  assert.deepEqual(chargeDifference(113, 75), { differs: true, text: 'Hello Service charged Rs 113; the quote was Rs 75 (Rs 38 more)' })
  assert.deepEqual(chargeDifference(60, 75), { differs: true, text: 'Hello Service charged Rs 60; the quote was Rs 75 (Rs 15 less)' })
  assert.deepEqual(chargeDifference(null, 75), { differs: false, text: null })
  assert.deepEqual(chargeDifference(75, null), { differs: false, text: null })
  assert.equal(chargeDifference(75.4, 75).differs, false)   // under a rupee is rounding, not a difference
})

const booked = { paymentMethod: 'COD', deliveryCharge: 100, carrierTrackingId: 'HS1', pathaoOrderId: null, trackingUrl: null }

test('codChargeChangeWarning: only a changed charge on a booked COD or partial-COD order', () => {
  assert.match(codChargeChangeWarning(booked, 150), /still collect the cash amount sent at booking/)
  assert.match(codChargeChangeWarning(booked, 150), /cancel.*re-book/i)
  assert.match(codChargeChangeWarning({ ...booked, paymentMethod: 'PARTIAL_COD' }, 50), /cash/)
  assert.equal(codChargeChangeWarning(booked, 100), null)               // unchanged
  assert.equal(codChargeChangeWarning(booked, null), null)              // nothing typed
  assert.equal(codChargeChangeWarning({ ...booked, paymentMethod: 'ESEWA' }, 150), null)   // prepaid collects no cash
  assert.equal(codChargeChangeWarning({ ...booked, carrierTrackingId: null }, 150), null)   // not booked
  assert.match(codChargeChangeWarning({ ...booked, carrierTrackingId: null, pathaoOrderId: 'P1' }, 150), /cash/)
  assert.match(codChargeChangeWarning({ ...booked, carrierTrackingId: null, trackingUrl: 'u' }, 150), /cash/)
})
