// The partner and tracking number a printed label shows.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { labelPartner, labelTrackingId, LABEL_LOGO_FILES } from './label-partner.ts'
import { existsSync } from 'node:fs'

test('a booked partner is named by its provider key, with its logo', () => {
  assert.deepEqual(labelPartner({ shippingProvider: 'HELLOSERVICE', shippingOption: 'Hello Service', carrierTrackingId: 'HS1' }),
    { key: 'HELLOSERVICE', name: 'Hello Service Nepal', logo: 'hello_service.png', detail: null })
  assert.equal(labelPartner({ shippingProvider: 'PATHAO', shippingOption: 'Pathao' }).logo, 'pathao.webp')
})

test('Pick & Drop shows the branch the parcel goes to', () => {
  const p = labelPartner({ shippingProvider: 'PICKNDROP', shippingOption: 'Pick & Drop — POKHARA', pndOrderId: 'ZEAD-1' })
  assert.equal(p.name, 'Pick & Drop')
  assert.equal(p.detail, 'POKHARA')
  assert.equal(labelPartner({ shippingProvider: 'PICKNDROP', shippingOption: 'Pick & Drop — Express (Same-day)' }).detail, null)
  assert.equal(labelPartner({ shippingProvider: 'PICKNDROP', shippingOption: 'Pick & Drop' }).detail, null)
})

test('an order booked by the old routes (no provider) is read from its words or its Pick & Drop id', () => {
  assert.equal(labelPartner({ shippingOption: 'Pick & Drop — CHABAHIL' }).key, 'PICKNDROP')
  assert.equal(labelPartner({ shippingOption: 'Pathao', pathaoOrderId: '4LHV8CX' }).key, 'PATHAO')
  assert.equal(labelPartner({ pndOrderId: 'ZEAD-920' }).key, 'PICKNDROP')
})

test('a courier typed by hand is named as typed, without a logo, once it has a tracking number', () => {
  assert.deepEqual(labelPartner({ shippingOption: 'Elites — BHANDARA', pathaoOrderId: 'EL-77' }),
    { key: 'OTHER', name: 'Elites — BHANDARA', logo: null, detail: null })
  assert.equal(labelPartner({ shippingOption: 'Elites — BHANDARA' }), null)
})

test('store pickup, the flat courier price and an order with nothing name nobody', () => {
  assert.equal(labelPartner({}), null)
  assert.equal(labelPartner({ shippingProvider: 'STORE_PICKUP', shippingOption: 'Self Pickup from Store' }), null)
  assert.equal(labelPartner({ shippingProvider: 'COURIER', shippingOption: 'Standard Courier Delivery', pathaoOrderId: 'X1' }), null)
  assert.equal(labelPartner({ shippingOption: 'Manual delivery', pathaoOrderId: 'X1' }), null)
})

test('the tracking number: the old columns first, then the partner id', () => {
  assert.equal(labelTrackingId({ pathaoOrderId: '4LHV8CX', carrierTrackingId: 'hash' }), '4LHV8CX')
  assert.equal(labelTrackingId({ pndOrderId: 'ZEAD-1', carrierTrackingId: 'ZEAD-1' }), 'ZEAD-1')
  assert.equal(labelTrackingId({ carrierTrackingId: 'HS-123' }), 'HS-123')
  assert.equal(labelTrackingId({}), null)
})

test('every logo file is in public/', () => {
  for (const f of LABEL_LOGO_FILES) assert.ok(existsSync(new URL(`../../../public/${f}`, import.meta.url)), f)
})

test('uploaded logos: known partners with a web or site address only', async () => {
  const { parseDeliveryLogos } = await import('./label-partner.ts')
  assert.deepEqual(parseDeliveryLogos('{"PATHAO":"https://x.test/p.png","PICKNDROP":"/uploads/a.webp","HELLOSERVICE":"javascript:alert(1)","DHL":"https://x.test/d.png"}'),
    { PATHAO: 'https://x.test/p.png', PICKNDROP: '/uploads/a.webp' })
  assert.deepEqual(parseDeliveryLogos('{"PATHAO":"//evil.test/p.png","PICKNDROP":"https://x.test/a b.png","HELLOSERVICE":7}'), {})
  for (const bad of [undefined, null, '', 'nope', '[]', '"x"']) assert.deepEqual(parseDeliveryLogos(bad), {})
})

test('partnerName: the bare name of a known partner for a customer message, else null', async () => {
  const { partnerName } = await import('./label-partner.ts')
  assert.equal(partnerName('PATHAO', 'Pathao'), 'Pathao')
  assert.equal(partnerName('PICKNDROP', 'Pick & Drop — POKHARA'), 'Pick & Drop')
  assert.equal(partnerName(null, 'Pick & Drop — Express (Same-day)'), 'Pick & Drop')
  assert.equal(partnerName('HELLOSERVICE', 'Hello Service'), 'Hello Service Nepal')
  assert.equal(partnerName('hellOservice', null), 'Hello Service Nepal')
  assert.equal(partnerName('STORE_PICKUP', 'Self Pickup from Store'), null)
  assert.equal(partnerName('COURIER', 'Standard Courier Delivery'), null)
  assert.equal(partnerName(null, 'Elites — BHANDARA'), null)
  assert.equal(partnerName(null, null), null)
  assert.equal(partnerName(), null)
})
