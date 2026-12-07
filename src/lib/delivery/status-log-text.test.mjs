import { test } from 'node:test'
import assert from 'node:assert/strict'
import { customerLogComment, staffLogDetail, ADDRESS_CORRECTED_COMMENT, CHARGE_CHANGED_COMMENT } from './status-log-text.ts'

test('the fixed staff comments carry no name, phone, address, staff identity or reason', () => {
  assert.equal(ADDRESS_CORRECTED_COMMENT, 'Delivery details corrected')
  assert.equal(CHARGE_CHANGED_COMMENT, 'Delivery charge updated')
})

test('a staff row never shows what staff typed or the old details, even when an older row stored them', () => {
  const leaked = 'Delivery details corrected by FAKE Staff. Before: name "FAKE Name", phone "9800000001", address "FAKE street 12"'
  for (const byCodeOnly of [true, false]) {
    assert.equal(customerLogComment({ source: 'ADMIN', rawStatus: 'delivery_address_corrected', comment: leaked }, byCodeOnly), 'Delivery details corrected')
    assert.equal(customerLogComment({ source: 'ADMIN', rawStatus: 'delivery_charge_changed', comment: 'changed by FAKE Staff: internal note' }, byCodeOnly), 'Delivery charge updated')
    assert.equal(customerLogComment({ source: 'ADMIN', rawStatus: 'return_refunded', comment: 'internal note' }, byCodeOnly), null)
    assert.equal(customerLogComment({ source: 'ADMIN', rawStatus: null, comment: 'x' }, byCodeOnly), null)
  }
})

test('carrier and system rows keep their comment; the customer\'s own address edit is hidden by code alone', () => {
  const carrier = { source: 'PICKNDROP', rawStatus: 'out_for_delivery', comment: 'Rider on the way' }
  assert.equal(customerLogComment(carrier, true), 'Rider on the way')
  assert.equal(customerLogComment(carrier, false), 'Rider on the way')
  const edit = { source: 'SYSTEM', rawStatus: 'address_edited_by_customer', comment: 'Customer updated delivery address to: FAKE street 12' }
  assert.equal(customerLogComment(edit, true), null)
  assert.equal(customerLogComment(edit, false), edit.comment) // their own order page, signed in
  assert.equal(customerLogComment({ source: 'SELLER', rawStatus: null, comment: 'Shipment entered' }, true), 'Shipment entered')
})

test('staffLogDetail: the before values, the reason and who, from the payload, for staff', () => {
  assert.equal(
    staffLogDetail('delivery_address_corrected', { by: 'FAKE Staff', before: { name: 'Old Name', phone: '9800000001', address: 'Old street' } }),
    'Corrected by FAKE Staff. Before: name "Old Name", phone "9800000001", address "Old street"',
  )
  assert.equal(staffLogDetail('delivery_address_corrected', { before: { name: 'a', phone: 'b', address: 'c' } }), 'Corrected. Before: name "a", phone "b", address "c"')
  assert.equal(staffLogDetail('delivery_charge_changed', { from: 150, to: 200, reason: 'Customer asked', by: 'FAKE Staff' }), 'Changed from Rs 150 to Rs 200 by FAKE Staff: Customer asked')
  assert.equal(staffLogDetail('delivery_charge_changed', { from: 150, to: 0 }), 'Changed from Rs 150 to Rs 0')
  for (const [raw, payload] of [['out_for_delivery', { before: {} }], ['delivery_address_corrected', null], ['delivery_charge_changed', {}], [null, undefined]]) {
    assert.equal(staffLogDetail(raw, payload), null)
  }
})
