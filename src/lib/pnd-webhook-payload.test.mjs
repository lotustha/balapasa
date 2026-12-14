import test from 'node:test'
import assert from 'node:assert/strict'
import { readPndEvent, pndPayloadKinds, pndPayloadShape } from './pnd-webhook-payload.ts'

// Reading a Pick & Drop webhook body (src/lib/pnd-webhook-payload.ts). The documented body is
// flat; the live sender (Frappe) has been refused with every post, so wrapped and renamed forms
// are read too.

const doc = {
  orderID: 'ZLI-1632', status: 'package_pickup_success', timestamp: '12-10-2026 11:58:48',
  tracking_number: 'CAN-106-114-611', comments: null, epod: null, package_type: 'Regular',
}

test('the documented flat body is read, with both ids as match keys', () => {
  const e = readPndEvent(doc)
  assert.equal(e.status, 'package_pickup_success')
  assert.equal(e.tracking_number, 'CAN-106-114-611')
  assert.deepEqual(e.ids, ['ZLI-1632', 'CAN-106-114-611'])
  assert.equal(e.timestamp, '12-10-2026 11:58:48')
})

test('a body wrapped in data, doc or message is read', () => {
  for (const key of ['data', 'doc', 'message']) {
    assert.equal(readPndEvent({ [key]: doc })?.status, 'package_pickup_success', key)
  }
})

test('a wrapper holding a JSON string is read', () => {
  assert.equal(readPndEvent({ data: JSON.stringify(doc) })?.status, 'package_pickup_success')
})

test('an order id alone, under any of its spellings, is enough', () => {
  for (const key of ['orderID', 'order_id', 'orderId', 'name']) {
    const e = readPndEvent({ [key]: 'ZLI-1632', status: 'delivered' })
    assert.deepEqual(e?.ids, ['ZLI-1632'], key)
  }
})

test('the status may come as workflow_state or order_status', () => {
  assert.equal(readPndEvent({ orderID: 'ZLI-1632', workflow_state: 'Delivered' })?.status, 'Delivered')
  assert.equal(readPndEvent({ orderID: 'ZLI-1632', order_status: 'out_for_delivery' })?.status, 'out_for_delivery')
})

test('no status, or no id at all, is not an event', () => {
  assert.equal(readPndEvent({ orderID: 'ZLI-1632' }), null)
  assert.equal(readPndEvent({ status: 'delivered' }), null)
  assert.equal(readPndEvent(null), null)
  assert.equal(readPndEvent('text'), null)
})

test('the same id twice is one match key; blank ids are dropped', () => {
  assert.deepEqual(readPndEvent({ orderID: ' ZLI-1632 ', tracking_number: 'ZLI-1632', status: 'x' })?.ids, ['ZLI-1632'])
  assert.deepEqual(readPndEvent({ orderID: '', tracking_number: 'T-1', status: 'x' })?.ids, ['T-1'])
})

test('the shape of a refused body names its keys, never its values', () => {
  const shape = pndPayloadShape({ data: { customer_phone: '9800000000', order: 'ZLI-1632' }, event: 'on_update' })
  assert.equal(shape, 'data{customer_phone,order},event')
  assert.ok(!shape.includes('9800000000'))
  assert.equal(pndPayloadShape([1, 2]), '[array]')
  assert.equal(pndPayloadShape('x'), '(string)')
})

test('the kinds of a refused body say which id or status value was unusable, never the value', () => {
  // The keys the live posts of 2026-12-10..11 carried; which value was unusable is not known yet.
  const body = { comments: 'secret words', epod: null, package_type: 'Regular', status: 'delivered', timestamp: 't', tracking_number: null }
  assert.equal(readPndEvent(body), null)
  assert.equal(pndPayloadKinds(body), 'tracking_number=null,status=string')
  assert.equal(pndPayloadKinds({ tracking_number: ' ', status: { name: 'x' } }), 'tracking_number=empty,status=object')
  assert.equal(pndPayloadKinds({ data: { name: 7, status: [] } }), 'wrapped.name=number,wrapped.status=array')
  assert.ok(!pndPayloadKinds(body).includes('delivered'))
  assert.equal(pndPayloadKinds('x'), '')
})
