import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSitePrint, labelData, invoiceData, sitePickLines, SITE_MAX_PRINT, SITE_SAY } from './site-print-rules.ts'

const shop = { name: 'SEED Gadget House', pickupAddress: 'Pickup lane 4, Patan', pickupDistrict: 'Lalitpur', phone: '9800000101' }
function order(over = {}) {
  return {
    orderCode: 'BPSSEED-K7Q4XM', stage: 'PACKED', placedAt: new Date('2026-12-01T06:00:00Z'), codAmount: 1100,
    subtotal: 1000, deliveryCharge: 100, total: 1100,
    customer: { name: 'Test Buyer', phone: '9800000011', address: 'Street 1', city: 'Kathmandu' },
    shop,
    shipment: { courierName: 'Some Courier', trackingId: 'TRK-0001' },
    items: [
      { name: 'USB-C cable', variant: '1 m', sku: 'CAB-1', picture: null, quantity: 2, price: 250 },
      { name: 'Charger', variant: null, sku: null, picture: 'https://example.invalid/c.jpg', quantity: 1, price: 500 },
    ],
    ...over,
  }
}
const vendor = { name: 'SEED Vendor One', pan: '600000001', phone: '9800000100' }

test('a label needs a tracking number and says so', () => {
  const out = labelData(order({ shipment: null }))
  assert.ok('skip' in out)
  assert.equal(out.skip, SITE_SAY.noTracking)
  assert.match(out.skip, /tracking number/)
})

test('a cancelled order is skipped', () => {
  const out = labelData(order({ stage: 'CANCELLED' }))
  assert.ok('skip' in out)
  assert.equal(out.skip, SITE_SAY.cancelled)
})

test('the cash on the label is the order\'s codAmount', () => {
  const out = labelData(order({ codAmount: 1234, total: 9999 }))
  assert.ok(!('skip' in out))
  assert.equal(out.cash, 1234)
  assert.equal(out.tracking, 'TRK-0001')
  assert.equal(out.courier, 'Some Courier')
  assert.equal(out.code, 'BPSSEED-K7Q4XM')
})

test('the sender is the shop, never the platform', () => {
  const out = labelData(order())
  assert.ok(!('skip' in out))
  assert.equal(out.from.name, 'SEED Gadget House')
  assert.equal(out.from.address, 'Pickup lane 4, Patan, Lalitpur')
  assert.equal(out.from.phone, '9800000101')
  assert.doesNotMatch(JSON.stringify(out.from), /bala ?pasa/i)
  assert.deepEqual(out.to, { name: 'Test Buyer', phone: '9800000011', address: 'Street 1, Kathmandu' })
})

test('a shop with no phone of its own sends from the vendor\'s phone', () => {
  const out = labelData(order({ shop: { ...shop, phone: null } }), { vendorPhone: '9800000100' })
  assert.ok(!('skip' in out))
  assert.equal(out.from.phone, '9800000100')
})

test('the invoice\'s seller is the vendor with its PAN', () => {
  const inv = invoiceData(order(), vendor)
  assert.equal(inv.seller.name, 'SEED Vendor One')
  assert.equal(inv.seller.shop, 'SEED Gadget House')
  assert.equal(inv.seller.pan, '600000001')
  assert.equal(inv.seller.address, 'Pickup lane 4, Patan, Lalitpur')
  assert.equal(inv.seller.phone, '9800000101')
  assert.equal(inv.code, 'BPSSEED-K7Q4XM')
  assert.equal(inv.date, '1 Dec 2026')
  assert.deepEqual(inv.lines.map(l => l.amount), [500, 500])
  assert.equal(inv.subtotal, 1000)
  assert.equal(inv.delivery, 100)
  assert.equal(inv.total, 1100)
  assert.equal(inv.buyer.name, 'Test Buyer')
  assert.equal('email' in inv.buyer, false)
})

test('an invoice of a vendor with no PAN carries an empty PAN, never a placeholder', () => {
  const inv = invoiceData(order(), { ...vendor, pan: '' })
  assert.equal(inv.seller.pan, '')
})

test('the pick list uses the order code as its id', () => {
  const lines = sitePickLines([
    order(),
    order({ orderCode: 'BPSSEED-AAAAAA', items: [{ name: 'USB-C cable', variant: '1 m', sku: 'cab-1 ', picture: null, quantity: 3, price: 250 }] }),
  ])
  const cable = lines.find(l => l.sku === 'CAB-1')
  assert.ok(cable)
  assert.equal(cable.quantity, 5, 'quantities are added, not rows counted')
  assert.deepEqual(cable.orders, ['BPSSEED-K7Q4XM', 'BPSSEED-AAAAAA'])
  const charger = lines.find(l => l.name === 'Charger')
  assert.equal(charger.image, 'https://example.invalid/c.jpg')
  assert.equal(charger.variation, '')
  assert.equal(lines[0].sku, 'CAB-1', 'items with a SKU come first')
})

test('more than 200 ids are refused', () => {
  const ids = Array.from({ length: SITE_MAX_PRINT + 1 }, (_, i) => `vo_${String(i).padStart(24, '0')}`)
  const out = parseSitePrint({ kind: 'label', ids: ids.join(',') })
  assert.ok('error' in out)
  assert.match(out.error, /200/)
  const ok = parseSitePrint({ kind: 'label', ids: ids.slice(0, SITE_MAX_PRINT) })
  assert.ok(!('error' in ok))
  assert.equal(ok.orderIds.length, SITE_MAX_PRINT)
})

test('an unknown paper falls back to A4', () => {
  const out = parseSitePrint({ kind: 'label', ids: 'vo_0123456789abcdef01234567', paper: 'letter' })
  assert.ok(!('error' in out))
  assert.equal(out.paper, 'a4')
  assert.equal(parseSitePrint({ kind: 'label', ids: 'vo_0123456789abcdef01234567' }).paper, 'a4')
  assert.equal(parseSitePrint({ kind: 'label', ids: 'vo_0123456789abcdef01234567', paper: 'a4x2' }).paper, 'a4x2')
})

test('a vendor order id and a plain id are read; anything else, no ids or an unknown kind are refused', () => {
  const out = parseSitePrint({ kind: 'pick-list', orderIds: ['vo_0123456789abcdef01234567', 'cm1abcdefgh123', 'vo_0123456789abcdef01234567'] })
  assert.ok(!('error' in out))
  assert.deepEqual(out.orderIds, ['vo_0123456789abcdef01234567', 'cm1abcdefgh123'])
  assert.ok('error' in parseSitePrint({ kind: 'label', ids: 'vo_1;DROP' }))
  assert.ok('error' in parseSitePrint({ kind: 'label', ids: '' }))
  assert.ok('error' in parseSitePrint({ kind: 'receipt', ids: 'cm1abcdefgh123' }))
  assert.ok('error' in parseSitePrint(null))
})
