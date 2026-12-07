import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hsnParcelBody as build, hsnExternalOrderId, HSN_NO_SHOP_MESSAGE } from './hsn-booking.ts'
import { normaliseNepalMobile } from './phone.ts'

const hsnParcelBody = (order, cfg, choice) => build(order, cfg, choice, normaliseNepalMobile)

const cfg = { isActive: true, shopId: 279, parcelTypeId: 18, serviceType: 1 }
const order = {
  id: 'ord_fake_1', orderCode: 'FAKE-ORDER-0001', shopId: null, name: 'FAKE Customer', phone: '+977 9800000000',
  address: 'FAKE Street 1', city: 'Kathmandu', house: 'FAKE House 2', road: 'FAKE Road', lat: 27.7, lng: 85.3,
  codAmount: 1499, isCod: true, declaredValue: 1499, expressDelivery: false, description: '1x FAKE Mug',
  deliveryNote: 'Call first', attempt: 0, trackingId: null,
  deliveryDest: { text: 'FAKE Street 1, Kalanki', inValley: true, hsn: { cityId: 9001, cityName: 'FAKE-KALANKI' } },
  parcel: { weightKg: 2.3, lengthCm: 10, widthCm: 10, heightCm: 10, quantity: 3, codAmount: 1499, subtotal: 1400 },
}

test('the body follows the API: whole kg rounded up, COD amount, pickup shop, parcel type, no nearby_landmark', () => {
  const { body, city } = hsnParcelBody(order, cfg, {})
  assert.deepEqual(city, { cityId: 9001, cityName: 'FAKE-KALANKI' })
  assert.deepEqual(body, {
    city_id: 9001,
    customer_name: 'FAKE Customer',
    service_type: 1,
    customer_address: 'FAKE House 2, FAKE Road, FAKE Street 1',
    customer_phone: '9800000000',
    parcel_type_id: 18,
    shop_id: 279,
    cash_collection: 1499,
    quantity: 3,
    weight: 3,
    external_order_id: 'FAKE-ORDER-0001',
    note: 'Call first',
    lat: '27.7',
    long: '85.3',
  })
  assert.equal('nearby_landmark' in body, false)
})

test('weight is at least 1 and quantity at least 1; name and address are cut to 191, the note to 500; no coordinates when unknown', () => {
  const long = 'x'.repeat(400)
  const { body } = hsnParcelBody({
    ...order, name: long, address: long, house: null, road: null, deliveryNote: long + long, lat: null, lng: null,
    parcel: { ...order.parcel, weightKg: 0, quantity: 0 },
  }, cfg, {})
  assert.equal(body.weight, 1)
  assert.equal(body.quantity, 1)
  assert.equal(body.customer_name.length, 191)
  assert.equal(body.customer_address.length, 191)
  assert.equal(body.note.length, 500)
  assert.equal('lat' in body, false)
  assert.equal('long' in body, false)
  assert.equal('note' in hsnParcelBody({ ...order, deliveryNote: null }, cfg, {}).body, false)
})

test('a city staff chose for this booking wins over the one saved at checkout', () => {
  const { body, city } = hsnParcelBody(order, cfg, { dest: { text: 'x', inValley: false, hsn: { cityId: 9002, cityName: 'FAKE-POKHARA' } } })
  assert.equal(body.city_id, 9002)
  assert.equal(city.cityName, 'FAKE-POKHARA')
})

test('the external order id is the order code, then -2, -3 on re-bookings (attempt counts earlier bookings)', () => {
  assert.equal(hsnExternalOrderId('FAKE-ORDER-0001', 0), 'FAKE-ORDER-0001')
  assert.equal(hsnExternalOrderId('FAKE-ORDER-0001', 1), 'FAKE-ORDER-0001-2')
  assert.equal(hsnExternalOrderId('FAKE-ORDER-0001', 2), 'FAKE-ORDER-0001-3')
  assert.equal(hsnParcelBody({ ...order, attempt: 1 }, cfg, {}).body.external_order_id, 'FAKE-ORDER-0001-2')
})

test('booking is refused before any call when something it needs is missing', () => {
  assert.throws(() => hsnParcelBody(order, { ...cfg, shopId: null }, {}), { message: HSN_NO_SHOP_MESSAGE })
  assert.equal(HSN_NO_SHOP_MESSAGE, 'Hello Service has not enabled a shop for the API; contact Hello Service Support')
  assert.throws(() => hsnParcelBody({ ...order, phone: '9612345678' }, cfg, {}), /10-digit mobile number starting 98 or 97/)
  assert.throws(() => hsnParcelBody({ ...order, deliveryDest: { text: 'x', inValley: false } }, cfg, {}), /no Hello Service city/)
  assert.throws(() => hsnParcelBody({ ...order, deliveryDest: null }, cfg, {}), /no Hello Service city/)
  assert.throws(() => hsnParcelBody(order, { ...cfg, isActive: false }, {}), /not set up/)
  assert.throws(() => hsnParcelBody(order, { ...cfg, parcelTypeId: null }, {}), /parcel type/)
})
