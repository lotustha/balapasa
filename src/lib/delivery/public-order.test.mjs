import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withoutShopOnlyFields, SHOP_ONLY_ORDER_FIELDS } from './public-order.ts'

test('the public order lookup never carries the buyer, the destination, the partner charge, the courier cash amount or the cron fields', () => {
  const order = {
    id: 'FAKE-order', status: 'SHIPPED', name: 'FAKE Recipient', carrierTrackingId: 'FAKE-TRACK', items: [{ name: 'FAKE item' }],
    buyerName: 'FAKE Buyer', buyerPhone: '9800000001', deliveryDest: { text: 'FAKE street', lat: 27.7, lng: 85.3 },
    carrierCharge: 95, quotedCharge: 100, carrierPolledAt: new Date(0), hsnAttempts: 2,
    carrierCod: 1595, carrierCodCheckedAt: new Date(0),
  }
  const out = withoutShopOnlyFields(order)
  assert.deepEqual(out, { id: 'FAKE-order', status: 'SHIPPED', name: 'FAKE Recipient', carrierTrackingId: 'FAKE-TRACK', items: [{ name: 'FAKE item' }] })
  for (const f of SHOP_ONLY_ORDER_FIELDS) assert.equal(f in out, false, f)
  assert.equal(order.buyerPhone, '9800000001') // the row itself is not changed
})

test('the signed-in order list omits exactly the same shop-only columns', async () => {
  const { SHOP_ONLY_OMIT } = await import('./public-order.ts')
  assert.deepEqual(Object.keys(SHOP_ONLY_OMIT).sort(), [...SHOP_ONLY_ORDER_FIELDS].sort())
  for (const v of Object.values(SHOP_ONLY_OMIT)) assert.equal(v, true)
  for (const f of ['buyerName', 'buyerPhone', 'deliveryDest', 'quotedCharge', 'carrierPolledAt', 'hsnAttempts', 'carrierCharge', 'carrierCod', 'carrierCodCheckedAt']) {
    assert.equal(SHOP_ONLY_OMIT[f], true, f)
  }
})
