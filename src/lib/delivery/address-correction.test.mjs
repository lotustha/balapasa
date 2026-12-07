import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canCorrectAddress, parseAddressCorrection as parse, addressCorrectionComment } from './address-correction.ts'
import { normaliseNepalMobile } from './phone.ts'
import { normaliseEmail } from '../normalise-email.ts'

const parseAddressCorrection = (b) => parse(b, { phone: normaliseNepalMobile, email: normaliseEmail })

const open = { status: 'PENDING', carrierTrackingId: null, pathaoOrderId: null, pndOrderId: null }

test('canCorrectAddress: an order with no parcel and not finished can be corrected', () => {
  assert.deepEqual(canCorrectAddress(open), { ok: true })
  assert.deepEqual(canCorrectAddress({ ...open, status: 'CONFIRMED' }), { ok: true })
  assert.deepEqual(canCorrectAddress({ ...open, pathaoOrderId: '' }), { ok: true })   // empty string is not a booking
})

test('canCorrectAddress: any partner id means a parcel is booked', () => {
  assert.deepEqual(canCorrectAddress({ ...open, carrierTrackingId: 'HS-1' }), { ok: false, reason: 'booked' })
  assert.deepEqual(canCorrectAddress({ ...open, pathaoOrderId: 'P1' }), { ok: false, reason: 'booked' })
  assert.deepEqual(canCorrectAddress({ ...open, pndOrderId: 'D1' }), { ok: false, reason: 'booked' })
})

test('canCorrectAddress: DELIVERED and CANCELLED are finished, and that wins over booked', () => {
  assert.deepEqual(canCorrectAddress({ ...open, status: 'DELIVERED' }), { ok: false, reason: 'finished' })
  assert.deepEqual(canCorrectAddress({ ...open, status: 'CANCELLED' }), { ok: false, reason: 'finished' })
  assert.deepEqual(canCorrectAddress({ ...open, status: 'DELIVERED', carrierTrackingId: 'HS-1' }), { ok: false, reason: 'finished' })
})

const good = { name: ' Sita Rai ', phone: '+977 98-1234-5678', address: ' Kalanki, Kathmandu ', lat: 27.7, lng: 85.3, email: ' Sita@Example.com ' }

test('parseAddressCorrection: trims, normalises the phone and the email, keeps a valid pin', () => {
  assert.deepEqual(parseAddressCorrection(good), {
    ok: true,
    value: { name: 'Sita Rai', phone: '9812345678', address: 'Kalanki, Kathmandu', email: 'sita@example.com', pin: { lat: 27.7, lng: 85.3 }, pick: undefined },
  })
})

test('parseAddressCorrection: email and pin are optional; a blank email clears it', () => {
  const r = parseAddressCorrection({ name: 'A', phone: '9812345678', address: 'Kalanki Kathmandu', email: '  ', pick: 'c1' })
  assert.equal(r.ok, true)
  assert.equal(r.value.email, null)
  assert.equal(r.value.pin, undefined)
  assert.equal(r.value.pick, 'c1')
  const r2 = parseAddressCorrection({ name: 'A', phone: '9812345678', address: 'Kalanki Kathmandu' })
  assert.equal(r2.value.email, undefined)   // not sent: leave the saved email alone
})

test('parseAddressCorrection: says what is wrong', () => {
  const err = (b) => parseAddressCorrection(b).error
  assert.match(err(null), /Invalid/)
  assert.match(err({ ...good, name: '  ' }), /name/i)
  assert.match(err({ ...good, phone: '12345' }), /mobile/i)
  assert.match(err({ ...good, address: 'abc' }), /address/i)
  assert.match(err({ ...good, email: 'not-an-email' }), /email/i)
  assert.match(err({ ...good, lat: 27.7, lng: undefined }), /pin/i)
  assert.match(err({ ...good, lat: 200, lng: 85 }), /pin/i)
})

test('addressCorrectionComment keeps the previous name, phone and address and who changed it', () => {
  const c = addressCorrectionComment({ name: 'Old Name', phone: '9800000001', address: 'Old street' }, 'Ram Staff')
  assert.match(c, /Old Name/)
  assert.match(c, /9800000001/)
  assert.match(c, /Old street/)
  assert.match(c, /by Ram Staff/)
  assert.doesNotMatch(addressCorrectionComment({ name: 'a', phone: 'b', address: 'c' }, null), / by /)
})
