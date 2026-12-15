import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  unbookedWrite, priorWasCancelled, rebookFailedMessage, cancelThenBook, NOTHING_TO_CANCEL, DELIVERY_CANCELLED_NOTE,
} from './rebook.ts'

test('the unbooked write clears every booking column, the courier amount and the option, and goes back to PENDING', () => {
  assert.deepEqual(unbookedWrite('FAKE note'), {
    pathaoOrderId: null, pndOrderId: null, pathaoHash: null, carrierTrackingId: null, carrierCharge: null,
    trackingUrl: null, carrierCod: null, carrierCodCheckedAt: null, shippingOption: null,
    status: 'PENDING', notes: 'FAKE note\n[Delivery cancelled]',
  })
})

test('the unbooked write never touches the money, the provider chosen at checkout or the attempt counters', () => {
  const w = unbookedWrite(null)
  for (const f of ['deliveryCharge', 'total', 'codAmount', 'shippingProvider', 'pndAttempts', 'hsnAttempts', 'deliveryDest', 'quotedCharge']) {
    assert.equal(f in w, false, f)
  }
  assert.equal(w.notes, DELIVERY_CANCELLED_NOTE)
  assert.equal(unbookedWrite('').notes, '[Delivery cancelled]')
})

const prior = (over = {}) => ({ asked: 1, cancelled: ['Pick & Drop'], warnings: [], manualSteps: [], ...over })

test('the old parcel counts as cancelled only when there was one and every partner asked cancelled it', () => {
  assert.equal(priorWasCancelled(prior()), true)
  assert.equal(priorWasCancelled(prior({ asked: 2, cancelled: ['Pick & Drop', 'Pathao'] })), true)
  // Nothing booked: nothing cancelled, the order is left as it is.
  assert.equal(priorWasCancelled(NOTHING_TO_CANCEL), false)
  // The cancel failed: the parcel is still live.
  assert.equal(priorWasCancelled(prior({ cancelled: [], warnings: ['Pick & Drop cancel: Error: FAKE'] })), false)
  // Hello Service only posts a comment: staff must still cancel by hand.
  assert.equal(priorWasCancelled(prior({ cancelled: [], manualSteps: ['Call Hello Service or cancel in their panel'] })), false)
  // The partner answered "not cancelled" without throwing.
  assert.equal(priorWasCancelled(prior({ cancelled: [] })), false)
  // Mixed: one partner cancelled, another failed. A live parcel is left, so the booking stays.
  assert.equal(priorWasCancelled(prior({ asked: 2, cancelled: ['Pick & Drop'], warnings: ['Pathao cancel: Error: FAKE'] })), false)
})

test('the failure message tells staff the old parcel went and to book again', () => {
  assert.equal(rebookFailedMessage(new Error('PnD create: branch not found.')),
    'The old parcel was cancelled. The new booking failed: PnD create: branch not found. Book again.')
  assert.equal(rebookFailedMessage('FAKE'), 'The old parcel was cancelled. The new booking failed: FAKE. Book again.')
  assert.equal(rebookFailedMessage(new Error('')), 'The old parcel was cancelled. The new booking failed: no reason given. Book again.')
})

// A fake order row and recording steps: no courier and no database.
function run(over) {
  const calls = []
  const row = { id: 'ord-FAKE-1', notes: 'FAKE', pathaoOrderId: 'PND-OLD' }
  const steps = {
    cancel: async () => { calls.push('cancel'); return over.prior },
    writeUnbooked: async (r) => { calls.push('unbook'); if (over.unbookThrows) throw new Error('db down'); return { ...r, ...unbookedWrite(r.notes) } },
    book: async (r) => { calls.push(['book', r.pathaoOrderId, r.notes]); if (over.bookThrows) throw new Error('FAKE courier refused'); return { trackingId: 'PND-NEW' } },
    onUnbookError: () => calls.push('unbook-error'),
  }
  return { calls, out: cancelThenBook(row, steps) }
}

test('no prior booking: nothing is unbooked and a failed booking throws as before', async () => {
  const ok = run({ prior: NOTHING_TO_CANCEL })
  const r = await ok.out
  assert.equal(r.ok, true)
  assert.equal(r.unbooked, false)
  assert.deepEqual(ok.calls, ['cancel', ['book', 'PND-OLD', 'FAKE']])
  const bad = run({ prior: NOTHING_TO_CANCEL, bookThrows: true })
  await assert.rejects(bad.out, /FAKE courier refused/)
  assert.deepEqual(bad.calls, ['cancel', ['book', 'PND-OLD', 'FAKE']])
})

test('cancelled then booked: the unbooked state is written first and the booking gets the fresh row and its note', async () => {
  const { calls, out } = run({ prior: prior() })
  const r = await out
  assert.equal(r.ok, true)
  assert.equal(r.unbooked, true)
  assert.deepEqual(r.booked, { trackingId: 'PND-NEW' })
  assert.deepEqual(calls, ['cancel', 'unbook', ['book', null, 'FAKE\n[Delivery cancelled]']])
})

test('cancelled then the booking fails: the order is left unbooked and staff are told to book again', async () => {
  const { calls, out } = run({ prior: prior(), bookThrows: true })
  const r = await out
  assert.equal(r.ok, false)
  assert.equal(r.error, 'The old parcel was cancelled. The new booking failed: FAKE courier refused. Book again.')
  assert.equal(r.row.status, 'PENDING')
  assert.equal(r.row.pathaoOrderId, null)
  assert.deepEqual(calls, ['cancel', 'unbook', ['book', null, 'FAKE\n[Delivery cancelled]']])
})

test('the cancel failed and the booking fails: the order keeps its live parcel and the error is thrown as before', async () => {
  const { calls, out } = run({ prior: prior({ cancelled: [], warnings: ['Pick & Drop cancel: Error: FAKE'] }), bookThrows: true })
  await assert.rejects(out, /FAKE courier refused/)
  assert.deepEqual(calls, ['cancel', ['book', 'PND-OLD', 'FAKE']])
})

test('Hello Service asked to cancel by hand: not unbooked', async () => {
  const { calls, out } = run({ prior: prior({ cancelled: [], manualSteps: ['Call Hello Service or cancel in their panel'] }) })
  const r = await out
  assert.equal(r.ok, true)
  assert.equal(r.unbooked, false)
  assert.deepEqual(calls, ['cancel', ['book', 'PND-OLD', 'FAKE']])
})

test('the unbooked write itself fails: the booking still goes on, and a failure still says the parcel was cancelled', async () => {
  const { calls, out } = run({ prior: prior(), unbookThrows: true, bookThrows: true })
  const r = await out
  assert.equal(r.ok, false)
  assert.match(r.error, /^The old parcel was cancelled\./)
  assert.deepEqual(calls, ['cancel', 'unbook', 'unbook-error', ['book', 'PND-OLD', 'FAKE']])
})

test('the unbooked write failed and so did the booking: staff are told the order still shows the old parcel', async () => {
  assert.equal(rebookFailedMessage(new Error('FAKE'), false),
    'The old parcel was cancelled. The new booking failed: FAKE. Book again. The order still shows the old parcel: use Cancel delivery before booking again.')
  assert.equal(rebookFailedMessage(new Error('FAKE'), true), 'The old parcel was cancelled. The new booking failed: FAKE. Book again.')
  const { out } = run({ prior: prior(), unbookThrows: true, bookThrows: true })
  assert.match((await out).error, /The order still shows the old parcel: use Cancel delivery before booking again\.$/)
  const { out: ok } = run({ prior: prior(), bookThrows: true })
  assert.doesNotMatch((await ok).error, /still shows/)
})

test('booked but not saved: the message starts with the label and tracking id, keeps the charge tail, and says what to do', async () => {
  const { bookedNotSavedMessage } = await import('./rebook.ts')
  const withCharge = bookedNotSavedMessage('Pick & Drop', 'PND-NEW', 150, true)
  assert.ok(withCharge.startsWith('The parcel was booked with Pick & Drop (tracking id PND-NEW)'))
  assert.equal(withCharge, 'The parcel was booked with Pick & Drop (tracking id PND-NEW), but the order could not be updated, so its delivery charge is still Rs 150. The tracking id is saved on the order: do not book again.')
  assert.equal(bookedNotSavedMessage('Pathao', 'DISP1', null, false),
    'The parcel was booked with Pathao (tracking id DISP1), but the order could not be updated. The order does not show this parcel: add the tracking id by hand and do not book again.')
})

test('the fallback write after a failed save carries the booking columns and never the money', async () => {
  const { withoutMoney } = await import('./rebook.ts')
  const { bookingWrite } = await import('./booking-rules.ts')
  const data = { status: 'CONFIRMED', pndOrderId: 'P', deliveryCharge: 150, total: 750, codAmount: 600, notes: 'n' }
  assert.deepEqual(withoutMoney(data), { status: 'CONFIRMED', pndOrderId: 'P', notes: 'n' })
  assert.equal(data.total, 750) // not changed in place
  const w = bookingWrite('PICKNDROP', { trackingId: 'P2', trackingUrl: null, charge: 90, label: 'Pick & Drop' }, { pndAttempts: 0, notes: null }, null, undefined)
  for (const f of ['deliveryCharge', 'total', 'codAmount']) assert.equal(f in w, false, f)
  assert.equal(w.pndOrderId, 'P2')
})
