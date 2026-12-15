import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isManualBooking, manualTabPrefill } from './manual-booking.ts'
import { bookingColumns } from './booking-rules.ts'

// What each booking path writes (assign-delivery), on top of the order before it.
const placed = { shippingProvider: 'PICKNDROP', shippingOption: 'Pick & Drop', pathaoOrderId: null, pathaoHash: null, pndOrderId: null, carrierTrackingId: null, trackingUrl: null, deliveryCharge: 150 }
const pndOld = (o) => ({ ...o, shippingProvider: 'PICKNDROP', pathaoOrderId: 'PND1', pndOrderId: 'PND1', pathaoHash: 'PND1', trackingUrl: 'https://pnd.example/PND1', carrierTrackingId: null, shippingOption: 'Pick & Drop — FAKE' })
const pathaoOld = (o) => ({ ...o, pathaoOrderId: 'DISP1', pathaoHash: 'HASH1', trackingUrl: null, carrierTrackingId: null, shippingOption: 'Pathao' })
const manual = (o, no = 'AR-123', partner = 'Aramex') => ({ ...o, pathaoOrderId: no, pathaoHash: no, trackingUrl: 'https://ar.example/x', shippingOption: partner })
const rider = (o) => manual(o, 'RIDER-RAM', 'Store Rider')
const reg = (o, key, booked) => ({ ...o, ...bookingColumns(key, booked, { pndAttempts: 0, hsnAttempts: 0 }) })
const pndNew = (o) => reg(o, 'PICKNDROP', { trackingId: 'PND2', trackingUrl: 'https://pnd.example/PND2', charge: 90, label: 'Pick & Drop' })
const pathaoNew = (o) => reg(o, 'PATHAO', { trackingId: 'HASH2', displayId: 'DISP2', trackingUrl: null, charge: 90, label: 'Pathao' })
const hsnNew = (o) => reg(o, 'HELLOSERVICE', { trackingId: 'HSN1', trackingUrl: null, charge: 75, label: 'Hello Service' })

test('partner bookings are never read as Manual', () => {
  for (const [name, o] of Object.entries({
    placed, pndOld: pndOld(placed), pathaoOld: pathaoOld(placed), pndNew: pndNew(placed), pathaoNew: pathaoNew(placed), hsnNew: hsnNew(placed),
    'hsn after a manual': hsnNew(manual(placed)), 'pnd after a manual': pndNew(manual(placed)), 'old pnd after a manual': pndOld(manual(placed)),
    'pathao after a manual': pathaoNew(manual(placed)),
  })) assert.equal(isManualBooking(o), false, name)
})

test('a Manual or Store Rider booking is Manual, whatever was booked before it', () => {
  for (const [name, o] of Object.entries({
    manual: manual(placed), rider: rider(placed), 'manual after pnd': manual(pndOld(placed)), 'manual after new pnd': manual(pndNew(placed)),
    'manual after pathao': manual(pathaoNew(placed)), 'manual after old pathao': manual(pathaoOld(placed)),
  })) assert.equal(isManualBooking(o), true, name)
})

test('the Manual tab starts empty over a partner booking, so saving it unedited cannot keep that parcel', () => {
  assert.deepEqual(manualTabPrefill(pndOld(placed)), { trackingNo: '', trackingUrl: '', charge: '150', partner: '' })
  assert.deepEqual(manualTabPrefill(pndNew({ ...placed, deliveryCharge: 0 })), { trackingNo: '', trackingUrl: '', charge: '', partner: '' })
})

test('the Manual tab is prefilled with the Manual booking it would replace', () => {
  assert.deepEqual(manualTabPrefill(manual(pndOld(placed))), { trackingNo: 'AR-123', trackingUrl: 'https://ar.example/x', charge: '150', partner: 'Aramex' })
})

test('an older Pick & Drop row (no pndOrderId yet, id in pathaoOrderId and pathaoHash) is not read as Manual', () => {
  const older = { ...placed, shippingOption: 'Pick & Drop — STANDARD', pathaoOrderId: 'PND0', pathaoHash: 'PND0', pndOrderId: null, carrierTrackingId: null, trackingUrl: 'https://pnd.example/PND0' }
  assert.equal(isManualBooking(older), false)
  assert.deepEqual(manualTabPrefill(older), { trackingNo: '', trackingUrl: '', charge: '150', partner: '' })
  // Any option naming a partner errs towards an empty tab.
  for (const option of ['Pathao', 'pick & drop', 'Hello Service']) assert.equal(isManualBooking({ ...manual(placed), shippingOption: option }), false, option)
})
