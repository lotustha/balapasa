import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chargeDifference, courierCodView, checkedLabel, recheckNote, plainChargeError } from './hsn-order-view.ts'
import { codToCollect } from './booking-rules.ts'
import { codMatch } from './cod-match.ts'

test('chargeDifference: same, different, and unknown figures', () => {
  assert.deepEqual(chargeDifference(75, 75), { differs: false, text: null })
  assert.deepEqual(chargeDifference(113, 75), { differs: true, text: 'Hello Service charged Rs 113; the quote was Rs 75 (Rs 38 more)' })
  assert.deepEqual(chargeDifference(60, 75), { differs: true, text: 'Hello Service charged Rs 60; the quote was Rs 75 (Rs 15 less)' })
  assert.deepEqual(chargeDifference(null, 75), { differs: false, text: null })
  assert.deepEqual(chargeDifference(75, null), { differs: false, text: null })
  assert.equal(chargeDifference(75.4, 75).differs, false)   // under a rupee is rounding, not a difference
})

const rs = n => `Rs ${n}`
const now = new Date('2026-12-14T10:00:00Z')        // 15:45 in Nepal, 14 Dec
const at = '2026-12-14T08:47:00Z'                   // 14:32 in Nepal, same day

test('checkedLabel: Nepal time, the day added only when it is not today', () => {
  assert.equal(checkedLabel(at, now), 'checked 14:32')
  assert.equal(checkedLabel(new Date(at), now), 'checked 14:32')
  assert.equal(checkedLabel('2026-12-12T08:47:00Z', now), 'checked 12 Dec 14:32')
  // 18:30 UTC on the 13th is 00:15 on the 14th in Nepal: still today there
  assert.equal(checkedLabel('2026-12-13T18:30:00Z', now), 'checked 00:15')
  assert.equal(checkedLabel(null, now), null)
  assert.equal(checkedLabel('not a date', now), null)
})

// The real rules, as the panel passes them: one source for the expected cash and the state.
const rules = { codToCollect, codMatch, money: rs }
const cod = { status: 'CONFIRMED', paymentMethod: 'COD', total: 500, advancePaid: null, carrierTrackingId: 'T1', pathaoOrderId: null, pndOrderId: null, trackingUrl: null, carrierCod: null, carrierCodCheckedAt: null }
const pnd = { canReport: true, changedThisVisit: false, finished: false }
const pathao = { canReport: false, changedThisVisit: false, finished: false }
const view = (o, opts) => courierCodView(o, opts, rules, now)

test('courierCodView: Pick & Drop COD with the courier amount equal, different, or not read', () => {
  assert.deepEqual(view({ ...cod, carrierCod: 500, carrierCodCheckedAt: at }, pnd), {
    tone: 'green', text: 'Courier amount matches (Rs 500)', hint: null, actions: [], checked: 'checked 14:32',
  })
  assert.deepEqual(view({ ...cod, carrierCod: 549, carrierCodCheckedAt: at }, pnd), {
    tone: 'red',
    text: 'Courier collects Rs 549 · order says Rs 500',
    hint: "Change the amount in the courier's dashboard, then press Re-check.",
    actions: ['recheck', 'rebook'],
    checked: 'checked 14:32',
  })
  assert.deepEqual(view(cod, pnd), { tone: 'grey', text: 'Courier amount not checked', hint: null, actions: ['check'], checked: null })
  // within half a rupee is the same amount
  assert.equal(view({ ...cod, carrierCod: 500.4 }, pnd).tone, 'green')
})

test('courierCodView: PARTIAL_COD expects the total less the advance', () => {
  const partial = { ...cod, paymentMethod: 'PARTIAL_COD', total: 1000, advancePaid: 300 }
  assert.equal(view({ ...partial, carrierCod: 700 }, pnd).text, 'Courier amount matches (Rs 700)')
  assert.equal(view({ ...partial, carrierCod: 1000 }, pnd).text, 'Courier collects Rs 1000 · order says Rs 700')
  assert.equal(view(partial, pathao).text, 'This courier does not report the cash amount. Make sure it collects Rs 700.')
})

test('courierCodView: a courier that cannot report still says what it must collect, and offers the cancel', () => {
  assert.deepEqual(view(cod, pathao), {
    tone: 'grey', text: 'This courier does not report the cash amount. Make sure it collects Rs 500.', hint: null, actions: ['rebook'], checked: null,
  })
  // a delivered or cancelled order is never offered the cancel
  assert.deepEqual(view(cod, { ...pathao, finished: true }).actions, [])
})

test('courierCodView: after a Change in this visit, an amount that is not known to match is amber', () => {
  const amber = "The parcel was booked with the old amount. Change it to Rs 500 in the courier's dashboard, or cancel and re-book."
  assert.deepEqual(view(cod, { ...pathao, changedThisVisit: true }), { tone: 'amber', text: amber, hint: null, actions: ['rebook'], checked: null })
  // Pick & Drop whose read failed or never ran: Re-check too
  assert.deepEqual(view(cod, { ...pnd, changedThisVisit: true }), { tone: 'amber', text: amber, hint: null, actions: ['recheck', 'rebook'], checked: null })
  assert.deepEqual(view(cod, { ...pnd, changedThisVisit: true, finished: true }).actions, ['recheck'])
  // a known mismatch stays red and a known match stays green: no amber on top
  assert.equal(view({ ...cod, carrierCod: 549 }, { ...pnd, changedThisVisit: true }).tone, 'red')
  assert.equal(view({ ...cod, carrierCod: 500 }, { ...pnd, changedThisVisit: true }).tone, 'green')
})

test('courierCodView: prepaid and unbooked orders show nothing', () => {
  assert.equal(view({ ...cod, paymentMethod: 'ESEWA', carrierCod: 500 }, pnd), null)
  assert.equal(view({ ...cod, paymentMethod: 'ESEWA' }, { ...pathao, changedThisVisit: true }), null)
  assert.equal(view({ ...cod, carrierTrackingId: null }, { ...pnd, changedThisVisit: true }), null)
})

test('courierCodView: never green without a stored amount, on any courier', () => {
  for (const opts of [pnd, pathao, { ...pnd, changedThisVisit: true }, { ...pathao, changedThisVisit: true }]) {
    for (const carrierCod of [null, undefined, NaN]) {
      assert.notEqual(view({ ...cod, carrierCod }, opts).tone, 'green')
    }
  }
})

test('courierCodView: a mismatch with no amount (bad input) falls back to the grey line, not nothing', () => {
  const lying = { ...rules, codMatch: () => 'mismatch' }
  assert.deepEqual(courierCodView(cod, pnd, lying, now), { tone: 'grey', text: 'Courier amount not checked', hint: null, actions: ['check'], checked: null })
  assert.equal(courierCodView(cod, pathao, lying, now).text, 'This courier does not report the cash amount. Make sure it collects Rs 500.')
})

test('plainChargeError: the two refusals in plain words; anything else is not a charge error', () => {
  assert.equal(plainChargeError('A reason is required'), 'A reason is required')
  assert.equal(plainChargeError('customerCharge must be a number of 0 or more'), 'Enter what the customer pays (0 for free delivery)')
  assert.equal(plainChargeError('deliveryCharge must be a number of 0 or more'), 'Enter what the customer pays (0 for free delivery)')
  assert.equal(plainChargeError('Pick & Drop is disabled'), null)
  assert.equal(plainChargeError(undefined), null)
})

test('courierReportsCod: only a Pick & Drop parcel tells us the cash amount (as readCarrierCod)', async () => {
  const { courierReportsCod } = await import('./hsn-order-view.ts')
  assert.equal(courierReportsCod({ shippingProvider: 'PICKNDROP', carrierTrackingId: 'FAKE-T1' }), true)
  assert.equal(courierReportsCod({ shippingProvider: 'PICKNDROP', pndOrderId: 'FAKE-P1' }), true)
  // chose Pick & Drop at checkout, booked by Manual, a rider or old Pathao: no parcel to ask about
  assert.equal(courierReportsCod({ shippingProvider: 'PICKNDROP', pathaoOrderId: 'FAKE-M1' }), false)
  assert.equal(courierReportsCod({ shippingProvider: 'PICKNDROP', carrierTrackingId: '', pndOrderId: null }), false)
  assert.equal(courierReportsCod({ shippingProvider: 'PATHAO', carrierTrackingId: 'FAKE-T1' }), false)
  assert.equal(courierReportsCod({ shippingProvider: 'HELLOSERVICE', carrierTrackingId: 'FAKE-T1' }), false)
  assert.equal(courierReportsCod({ shippingProvider: null, pndOrderId: 'FAKE-P1' }), false)
})

test('a cash order on PICKNDROP booked by Manual says what to collect, with no Check', async () => {
  const { courierReportsCod } = await import('./hsn-order-view.ts')
  const order = { paymentMethod: 'COD', total: 1500, advancePaid: null, shippingProvider: 'PICKNDROP', pathaoOrderId: 'FAKE-M1', trackingUrl: null }
  const v = view(order, { canReport: courierReportsCod(order), changedThisVisit: false, finished: false })
  assert.equal(v.text, 'This courier does not report the cash amount. Make sure it collects Rs 1500.')
  assert.deepEqual(v.actions, ['rebook'])
})

test('recheckNote: what a Re-check that got no amount says', () => {
  assert.equal(recheckNote('unknown', false), 'This courier does not report the cash amount')
  assert.equal(recheckNote('unknown', true), 'The courier did not answer. Try again later.')
  assert.equal(recheckNote('match', true), null)
  assert.equal(recheckNote('mismatch', true), null)
})
