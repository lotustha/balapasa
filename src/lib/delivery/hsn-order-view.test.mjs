import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chargeDifference, courierCodLine, checkedLabel, recheckNote } from './hsn-order-view.ts'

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

test('courierCodLine: mismatch is red, says both amounts, offers Re-check and Cancel and re-book', () => {
  const v = courierCodLine({ state: 'mismatch', carrierCod: 549, expected: 500, canReport: true, checkedAt: at }, rs, now)
  assert.deepEqual(v, {
    tone: 'red',
    text: 'Courier collects Rs 549 · order says Rs 500',
    hint: "Change the amount in the courier's dashboard, then press Re-check.",
    actions: ['recheck', 'rebook'],
    checked: 'checked 14:32',
  })
})

test('courierCodLine: mismatch keeps both buttons and the hint on any courier', () => {
  const v = courierCodLine({ state: 'mismatch', carrierCod: 549, expected: 500, canReport: false, checkedAt: null }, rs, now)
  assert.equal(v.text, 'Courier collects Rs 549 · order says Rs 500')
  assert.deepEqual(v.actions, ['recheck', 'rebook'])
  assert.equal(v.checked, null)
  // a delivered or cancelled order is never offered the cancel
  assert.deepEqual(courierCodLine({ state: 'mismatch', carrierCod: 549, expected: 500, canReport: true, checkedAt: null, finished: true }, rs, now).actions, ['recheck'])
})

test('recheckNote: what a Re-check that got no amount says', () => {
  assert.equal(recheckNote('unknown', false), 'This courier does not report the cash amount')
  assert.equal(recheckNote('unknown', true), 'The courier did not answer. Try again later.')
  assert.equal(recheckNote('match', true), null)
  assert.equal(recheckNote('mismatch', true), null)
})

test('courierCodLine: match is green with the amount', () => {
  assert.deepEqual(courierCodLine({ state: 'match', carrierCod: 500, expected: 500, canReport: true, checkedAt: at }, rs, now), {
    tone: 'green', text: 'Courier amount matches (Rs 500)', hint: null, actions: [], checked: 'checked 14:32',
  })
})

test('courierCodLine: unknown is grey with Check, or says the courier does not report it', () => {
  assert.deepEqual(courierCodLine({ state: 'unknown', carrierCod: null, expected: 500, canReport: true, checkedAt: null }, rs, now), {
    tone: 'grey', text: 'Courier amount not checked', hint: null, actions: ['check'], checked: null,
  })
  assert.deepEqual(courierCodLine({ state: 'unknown', carrierCod: null, expected: 500, canReport: false, checkedAt: null }, rs, now), {
    tone: 'grey', text: 'This courier does not report the cash amount', hint: null, actions: [], checked: null,
  })
})

test('courierCodLine: not_needed (prepaid or not booked) shows nothing', () => {
  assert.equal(courierCodLine({ state: 'not_needed', carrierCod: null, expected: 0, canReport: true, checkedAt: null }, rs, now), null)
  assert.equal(courierCodLine({ state: 'not_needed', carrierCod: 500, expected: 500, canReport: false, checkedAt: at }, rs, now), null)
})

test('courierReportsCod: only Pick & Drop tells us the cash amount (as readCarrierCod)', async () => {
  const { courierReportsCod } = await import('./hsn-order-view.ts')
  assert.equal(courierReportsCod('PICKNDROP'), true)
  assert.equal(courierReportsCod('PATHAO'), false)
  assert.equal(courierReportsCod('HELLOSERVICE'), false)
  assert.equal(courierReportsCod(null), false)
})
