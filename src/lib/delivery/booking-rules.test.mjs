import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  codToCollect, isNewFormatBody, asDestination, pndBookingBranch, pndVendorRef, pndParcelFields,
  pickPathaoOption, positiveCharge, bookedWith, bookingTrackingId, bookingColumns, toOrderForBooking,
  parseChargeChange, parseCustomerCharge, pathaoKnownCharge, chargeFields, withPlannedCharge, bookingWrite,
} from './booking-rules.ts'

// An order row as Prisma returns it, with only the fields the rules read.
const row = (over = {}) => ({
  id: 'ord-FAKE-1', orderCode: 'BLP-FAKE-0001', name: 'FAKE Buyer', phone: '+977 9800000000',
  address: 'FAKE street 1', city: 'Kathmandu', house: '12', road: 'FAKE road', lat: null, lng: null,
  total: 750, subtotal: 600, deliveryCharge: 150, codAmount: null, advancePaid: null,
  paymentMethod: 'COD', expressDelivery: false, deliveryNote: null, deliveryDest: null,
  pndAttempts: 0, shippingProvider: 'PICKNDROP', shippingOption: 'Pick & Drop',
  carrierTrackingId: null, pndOrderId: null, pathaoOrderId: null, pathaoHash: null,
  ...over,
})

test('cash to collect: whole total for COD, the remainder for part-paid, nothing for prepaid', () => {
  assert.equal(codToCollect({ paymentMethod: 'COD', advancePaid: null }, 750), 750)
  assert.equal(codToCollect({ paymentMethod: 'PARTIAL_COD', advancePaid: 200 }, 750), 550)
  assert.equal(codToCollect({ paymentMethod: 'PARTIAL_COD', advancePaid: 300 }, 1000), 700)
  assert.equal(codToCollect({ paymentMethod: 'PARTIAL_COD', advancePaid: 900 }, 750), 0)
  assert.equal(codToCollect({ paymentMethod: 'ESEWA', advancePaid: null }, 750), 0)
})

test('a body is new-format only with a provider and no type', () => {
  assert.equal(isNewFormatBody({ provider: 'PICKNDROP' }), true)
  assert.equal(isNewFormatBody({ provider: 'PATHAO', optionId: 'pathao-1', notes: 'x' }), true)
  // Anything with `type` is the old format, whatever else it carries.
  assert.equal(isNewFormatBody({ type: 'PICKNDROP', deliveryCharge: 135 }), false)
  assert.equal(isNewFormatBody({ type: 'PATHAO', provider: 'PATHAO' }), false)
  assert.equal(isNewFormatBody({ type: 'MANUAL' }), false)
  assert.equal(isNewFormatBody({}), false)
  assert.equal(isNewFormatBody(null), false)
  assert.equal(isNewFormatBody({ provider: 42 }), false)
})

test('a destination from JSON keeps only well-typed fields', () => {
  assert.equal(asDestination(null), null)
  assert.equal(asDestination('Kathmandu'), null)
  assert.equal(asDestination([1]), null)
  const d = asDestination({ text: 'FAKE tole', inValley: true, lat: 27.7, lng: 'x', pnd: { branch: 'FAKE HUB', area: 7 }, hsn: { cityId: 3, cityName: 'FAKE' } })
  assert.deepEqual(d, { text: 'FAKE tole', inValley: true, lat: 27.7, pnd: { branch: 'FAKE HUB' }, hsn: { cityId: 3, cityName: 'FAKE' } })
  assert.deepEqual(asDestination({ pnd: { branch: '  ' } }), { text: '', inValley: false })
})

test('Pick & Drop books with the saved branch first, then the chosen destination, else nothing (the caller guesses)', () => {
  const saved = { text: '', inValley: true, pnd: { branch: 'FAKE SAVED' } }
  const chosen = { text: '', inValley: true, pnd: { branch: 'FAKE CHOSEN' } }
  assert.equal(pndBookingBranch(saved, chosen), 'FAKE SAVED')
  assert.equal(pndBookingBranch(null, chosen), 'FAKE CHOSEN')
  assert.equal(pndBookingBranch({ text: '', inValley: true }, chosen), 'FAKE CHOSEN')
  assert.equal(pndBookingBranch(null, undefined), undefined)
  assert.equal(pndBookingBranch({ text: '', inValley: true }, { text: '', inValley: true }), undefined)
})

test('Pick & Drop vendor reference and parcel fields follow the old route', () => {
  assert.equal(pndVendorRef('ord-1', 0), 'ord-1')
  assert.equal(pndVendorRef('ord-1', 2), 'ord-1-2')
  const p = { quantity: 1, codAmount: 0, subtotal: 0 }
  assert.deepEqual(pndParcelFields({ ...p, weightKg: 0, lengthCm: 0, widthCm: 0, heightCm: 0 }), { weightKg: 1, dimWeight: undefined })
  assert.deepEqual(pndParcelFields({ ...p, weightKg: 2.5, lengthCm: 30, widthCm: 0, heightCm: 5 }),
    { weightKg: 2.5, dimWeight: { lengthCm: 30, widthCm: 1, heightCm: 5 } })
})

test('a Pathao option is the one named, or the first; a named option that is gone is an error', () => {
  const opts = [{ id: 1, charge: 160 }, { id: 2, charge: 210 }]
  assert.equal(pickPathaoOption(opts, 'pathao-2').id, 2)
  assert.equal(pickPathaoOption(opts, undefined).id, 1)
  assert.throws(() => pickPathaoOption(opts, 'pathao-9'), /no longer offers/)
  assert.throws(() => pickPathaoOption([], undefined), /no service option/)
})

test('a partner charge is kept only when it is a positive number', () => {
  assert.equal(positiveCharge(135), 135)
  assert.equal(positiveCharge('210'), 210)
  assert.equal(positiveCharge(0), null)
  assert.equal(positiveCharge(undefined), null)
  assert.equal(positiveCharge('abc'), null)
})

test('which partner an order is booked with: the old provider-or-option test', () => {
  assert.equal(bookedWith('PICKNDROP', row()), true)
  assert.equal(bookedWith('PATHAO', row()), false)
  // An order placed for Pick & Drop and booked on Pathao by the old route answers both (pinned today).
  assert.equal(bookedWith('PATHAO', row({ shippingOption: 'Pathao' })), true)
  assert.equal(bookedWith('PICKNDROP', row({ shippingOption: 'Pathao' })), true)
  assert.equal(bookedWith('HELLOSERVICE', row({ shippingProvider: 'HELLOSERVICE', shippingOption: 'Hello Service' })), true)
  assert.equal(bookedWith('HELLOSERVICE', row()), false)
})

test("the booking's partner id: the new column for its own partner, else the old columns", () => {
  assert.equal(bookingTrackingId('PICKNDROP', row({ pndOrderId: 'FAKE-PND-1', pathaoOrderId: 'FAKE-PND-1' })), 'FAKE-PND-1')
  assert.equal(bookingTrackingId('PICKNDROP', row({ pathaoOrderId: 'FAKE-OLD' })), 'FAKE-OLD')
  assert.equal(bookingTrackingId('PATHAO', row({ pathaoHash: 'fakehash', pathaoOrderId: 'FAKE001' })), 'fakehash')
  assert.equal(bookingTrackingId('PICKNDROP', row({ carrierTrackingId: 'FAKE-NEW', pndOrderId: 'FAKE-OLD' })), 'FAKE-NEW')
  // The new column belongs to the order's own partner only.
  assert.equal(bookingTrackingId('PATHAO', row({ carrierTrackingId: 'FAKE-PND-1', pathaoHash: 'fakehash' })), 'fakehash')
  assert.equal(bookingTrackingId('PATHAO', row()), null)
  assert.equal(bookingTrackingId('HELLOSERVICE', row({ shippingProvider: 'HELLOSERVICE', carrierTrackingId: 'FAKE-HSN-1' })), 'FAKE-HSN-1')
})

test('booking columns write the tracking columns as today and never the money', () => {
  const pnd = bookingColumns('PICKNDROP', { trackingId: 'FAKE-PND-1', trackingUrl: 'x/1', charge: 135, raw: {}, label: 'Pick & Drop — FAKE HUB' }, row({ pndAttempts: 1 }))
  assert.deepEqual(pnd, {
    status: 'CONFIRMED', shippingProvider: 'PICKNDROP', shippingOption: 'Pick & Drop — FAKE HUB',
    carrierTrackingId: 'FAKE-PND-1', carrierCharge: 135, trackingUrl: 'x/1',
    pathaoOrderId: 'FAKE-PND-1', pndOrderId: 'FAKE-PND-1', pathaoHash: 'FAKE-PND-1', pndAttempts: 2,
  })
  const pathao = bookingColumns('PATHAO', { trackingId: 'fakehash', displayId: 'FAKE001', trackingUrl: null, charge: null, raw: {}, label: 'Pathao' }, row())
  assert.deepEqual(pathao, {
    status: 'CONFIRMED', shippingProvider: 'PATHAO', shippingOption: 'Pathao',
    carrierTrackingId: 'fakehash', carrierCharge: null, trackingUrl: null,
    pathaoOrderId: 'FAKE001', pathaoHash: 'fakehash', pndOrderId: null,
  })
  for (const cols of [pnd, pathao]) {
    for (const k of ['deliveryCharge', 'total', 'codAmount', 'deliveryDest', 'quotedCharge']) assert.ok(!(k in cols), k)
  }
  const other = bookingColumns('HELLOSERVICE', { trackingId: 'FAKE-HSN-1', trackingUrl: null, charge: 100, raw: {} }, row())
  assert.equal(other.shippingOption, null)
  assert.equal(other.carrierTrackingId, 'FAKE-HSN-1')
})

test('the order handed to a partner: cash from the unchanged total, the saved destination, the old ids', () => {
  const pkg = { weightKg: 0, lengthCm: 20, widthCm: 0, heightCm: 0 }
  const o = toOrderForBooking(row({ paymentMethod: 'PARTIAL_COD', advancePaid: 200, deliveryDest: { text: 'FAKE', inValley: true, pnd: { branch: 'FAKE HUB' } }, pndOrderId: 'FAKE-PND-1' }),
    { key: 'PICKNDROP', description: '1× FAKE thing', quantity: 1, pkg })
  assert.equal(o.codAmount, 550)
  assert.equal(o.isCod, true)
  assert.equal(o.declaredValue, 750)
  assert.equal(o.description, '1× FAKE thing')
  assert.deepEqual(o.deliveryDest, { text: 'FAKE', inValley: true, pnd: { branch: 'FAKE HUB' } })
  assert.equal(o.trackingId, 'FAKE-PND-1')
  assert.equal(o.attempt, 0)
  assert.deepEqual(o.parcel, { weightKg: 0, lengthCm: 20, widthCm: 0, heightCm: 0, quantity: 1, codAmount: 550, subtotal: 600 })
  const prepaid = toOrderForBooking(row({ paymentMethod: 'KHALTI', orderCode: null }), { key: 'PATHAO', description: '', quantity: 0, pkg })
  assert.equal(prepaid.codAmount, 0)
  assert.equal(prepaid.isCod, false)
  assert.equal(prepaid.orderCode, 'ord-FAKE-1')
  // The shop picks the courier account: null for a house order (and for a row without the column).
  assert.equal(o.shopId, null)
  assert.equal(toOrderForBooking(row({ shopId: 'shop_FAKE_1' }), { key: 'HELLOSERVICE', description: '', quantity: 1, pkg }).shopId, 'shop_FAKE_1')
})

test('a change to the customer charge needs a number of 0 or more and a reason', () => {
  assert.deepEqual(parseChargeChange({ deliveryCharge: 200, reason: ' Customer asked ' }), { deliveryCharge: 200, reason: 'Customer asked' })
  assert.deepEqual(parseChargeChange({ deliveryCharge: 0, reason: 'Free' }), { deliveryCharge: 0, reason: 'Free' })
  for (const bad of [{ deliveryCharge: -1, reason: 'x' }, { deliveryCharge: '200', reason: 'x' }, { deliveryCharge: Number.NaN, reason: 'x' },
    { deliveryCharge: Infinity, reason: 'x' }, { deliveryCharge: 200 }, { deliveryCharge: 200, reason: '  ' }, null]) {
    assert.ok('error' in parseChargeChange(bad), JSON.stringify(bad))
  }
})

test('a second Hello Service booking of an order gets the -2 suffix', async () => {
  const { hsnExternalOrderId } = await import('./hsn-booking.ts')
  const pkg = { weightKg: 1, lengthCm: 0, widthCm: 0, heightCm: 0 }
  const book = r => toOrderForBooking(r, { key: 'HELLOSERVICE', description: '', quantity: 1, pkg })
  let order = row({ shippingProvider: 'HELLOSERVICE', hsnAttempts: 0 })
  assert.equal(hsnExternalOrderId('BLP-FAKE-0001', book(order).attempt), 'BLP-FAKE-0001')
  // The first booking is recorded, so the next one counts one earlier booking.
  const cols = bookingColumns('HELLOSERVICE', { trackingId: 'FAKE-HSN-1', trackingUrl: null, charge: 100, raw: {} }, order)
  assert.equal(cols.hsnAttempts, 1)
  order = row({ shippingProvider: 'HELLOSERVICE', hsnAttempts: cols.hsnAttempts })
  assert.equal(book(order).attempt, 1)
  assert.equal(hsnExternalOrderId('BLP-FAKE-0001', book(order).attempt), 'BLP-FAKE-0001-2')
  assert.equal(hsnExternalOrderId('BLP-FAKE-0001', book(row({ hsnAttempts: 2 })).attempt), 'BLP-FAKE-0001-3')
  // Other partners keep their own counters.
  assert.equal(toOrderForBooking(row({ hsnAttempts: 2 }), { key: 'PATHAO', description: '', quantity: 1, pkg }).attempt, 0)
  assert.ok(!('hsnAttempts' in bookingColumns('PATHAO', { trackingId: 'h', trackingUrl: null, charge: null, raw: {} }, row())))
})

test("a customer charge sent with a booking: absent or unchanged is no change; a new one needs a reason", () => {
  assert.deepEqual(parseCustomerCharge({ provider: 'PICKNDROP' }, 150), { change: null })
  assert.deepEqual(parseCustomerCharge({ provider: 'PICKNDROP', customerCharge: null }, 150), { change: null })
  assert.deepEqual(parseCustomerCharge({ customerCharge: 150 }, 150), { change: null })
  assert.deepEqual(parseCustomerCharge({ customerCharge: 101, reason: ' Customer asked ' }, 150), { change: { deliveryCharge: 101, reason: 'Customer asked' } })
  assert.deepEqual(parseCustomerCharge({ customerCharge: 101 }, 150), { error: 'A reason is required' })
  assert.deepEqual(parseCustomerCharge({ customerCharge: 101, reason: '  ' }, 150), { error: 'A reason is required' })
  // Free delivery stays free unless staff send a positive charge with a reason.
  assert.deepEqual(parseCustomerCharge({}, 0), { change: null })
  assert.deepEqual(parseCustomerCharge({ customerCharge: 0 }, 0), { change: null })
  assert.deepEqual(parseCustomerCharge({ customerCharge: 80, reason: 'Outside the valley' }, 0), { change: { deliveryCharge: 80, reason: 'Outside the valley' } })
  for (const bad of [-1, '101', Number.NaN, Infinity, true]) {
    const r = parseCustomerCharge({ customerCharge: bad, reason: 'x' }, 150)
    assert.ok('error' in r && r.error !== 'A reason is required', String(bad))
  }
})

test('old-format Pathao: the charge known before the parcel is created, so the cash matches the total written', () => {
  // Free delivery is written as 0 whatever is sent.
  assert.equal(pathaoKnownCharge(0, 101), 0)
  assert.equal(pathaoKnownCharge(null, undefined), 0)
  // The request's charge is the one written afterwards.
  assert.equal(pathaoKnownCharge(150, 101), 101)
  assert.equal(pathaoKnownCharge(150, 0), 0)
  // No usable charge in the request: it comes from Pathao's answer, unknown before the call.
  assert.equal(pathaoKnownCharge(150, undefined), null)
  assert.equal(pathaoKnownCharge(150, null), null)
  assert.equal(pathaoKnownCharge(150, '101'), null)
  // The cash for a COD order of subtotal 1000, charge 150 → 101: from the new total, not the old one.
  const order = { paymentMethod: 'COD', advancePaid: null }
  const before = codToCollect(order, 1150)
  const after = codToCollect(order, 1000 + pathaoKnownCharge(150, 101))
  assert.equal(before, 1150)
  assert.equal(after, 1101)
})

test('a booking with a new customer charge: the partner gets the planned cash, the write carries the money and the booking', () => {
  const pkg = { weightKg: 1, lengthCm: 0, widthCm: 0, heightCm: 0 }
  const booked = { trackingId: 'FAKE-PND-9', trackingUrl: 'x/9', charge: 120, raw: {}, label: 'Pick & Drop — FAKE HUB' }
  const hand = o => toOrderForBooking(o, { key: 'PICKNDROP', description: '', quantity: 1, pkg })
  const stored = row({ total: 749, deliveryCharge: 150, notes: null })

  // COD, 150 → 101 (total 700 from computeOrderTotal): cash is the new total.
  const planned = chargeFields(stored, 101, 700)
  assert.deepEqual(planned, { deliveryCharge: 101, total: 700, codAmount: null })
  const handed = hand(withPlannedCharge(stored, planned))
  assert.equal(handed.codAmount, 700)
  assert.equal(handed.parcel.codAmount, 700)
  assert.equal(handed.declaredValue, 700)
  const write = bookingWrite('PICKNDROP', booked, stored, planned, 'FAKE note')
  assert.deepEqual(write, {
    deliveryCharge: 101, total: 700, codAmount: null,
    ...bookingColumns('PICKNDROP', booked, stored),
    carrierCod: null, carrierCodCheckedAt: null,
    notes: '[Delivery] FAKE note',
  })

  // No change: the stored row is handed over unchanged and the write has no money field.
  assert.equal(withPlannedCharge(stored, null), stored)
  assert.equal(hand(withPlannedCharge(stored, null)).codAmount, 749)
  const plain = bookingWrite('PICKNDROP', booked, stored, null, undefined)
  for (const k of ['deliveryCharge', 'total', 'codAmount']) assert.ok(!(k in plain), k)
  assert.equal(plain.notes, null)
  assert.equal(plain.carrierCod, null)

  // Part-paid, advance 200: codAmount follows the new total, the partner collects the remainder.
  const partial = row({ paymentMethod: 'PARTIAL_COD', advancePaid: 200, codAmount: 549, total: 749 })
  const pp = chargeFields(partial, 101, 700)
  assert.deepEqual(pp, { deliveryCharge: 101, total: 700, codAmount: 500 })
  assert.equal(hand(withPlannedCharge(partial, pp)).codAmount, 500)

  // Prepaid: the total changes in the books, the partner collects nothing.
  const prepaid = row({ paymentMethod: 'KHALTI', codAmount: null, total: 749 })
  const kp = chargeFields(prepaid, 101, 700)
  assert.deepEqual(kp, { deliveryCharge: 101, total: 700, codAmount: null })
  const handedPrepaid = hand(withPlannedCharge(prepaid, kp))
  assert.equal(handedPrepaid.codAmount, 0)
  assert.equal(handedPrepaid.declaredValue, 700)
})

test('old-format Pathao: the cash sent and the total written come from one figure', () => {
  // The route computes knownTotal once from pathaoKnownCharge and uses it for both.
  const order = { paymentMethod: 'PARTIAL_COD', advancePaid: 200 }
  const subtotal = 1000
  const knownTotal = subtotal + pathaoKnownCharge(150, 101)
  const cashSent = codToCollect(order, knownTotal)
  const totalWritten = knownTotal
  assert.equal(cashSent, codToCollect(order, totalWritten))
  assert.equal(cashSent, 901)
})
