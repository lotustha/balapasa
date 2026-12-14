import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapPndStatus, mapPathaoStatus, STAGE, mapPndPolledStatus, pndPolledCurrentStatus, PND_POLLED_STATUS } from './tracking-map.ts'

test('out_for_delivery is not Delivered', () => {
  assert.equal(mapPndStatus('out_for_delivery'), STAGE.SHIPPED)
  assert.equal(mapPathaoStatus('out_for_delivery'), STAGE.SHIPPED)
  assert.equal(mapPndStatus('Out For Delivery'), STAGE.SHIPPED)
})
test('delivery_failed_and_cancelled is failed', () => {
  assert.equal(mapPndStatus('delivery_failed_and_cancelled'), -1)
  assert.equal(mapPathaoStatus('delivery_failed'), -1)
})
test('returns are failed, not delivered', () => {
  assert.equal(mapPndStatus('returned_to_vendor'), -1)
})
test('Delivered is Delivered', () => {
  assert.equal(mapPndStatus('Delivered'), STAGE.DELIVERED)
  assert.equal(mapPathaoStatus('Delivered'), STAGE.DELIVERED)
})
test('package_pickup_success is the picked-up stage', () => {
  assert.equal(mapPndStatus('package_pickup_success'), STAGE.PROCESSING)
})

// ── Pick & Drop polled (get_order_details) ──────────────────────────────────

const polled = raw => { const m = mapPndPolledStatus(raw); return m && [m.stage, m.flag] }

test('polled: Open changes nothing', () => assert.deepEqual(polled('Open'), [null, false]))
test('polled: Received is shipped', () => assert.deepEqual(polled('Received'), ['SHIPPED', false]))
test('polled: Processing in Branch is shipped', () => assert.deepEqual(polled('Processing in Branch'), ['SHIPPED', false]))
test('polled: Sent for Delivery is shipped, not delivered', () => assert.deepEqual(polled('Sent for Delivery'), ['SHIPPED', false]))
test('polled: Delivered is delivered', () => assert.deepEqual(polled('Delivered'), ['DELIVERED', false]))
test('polled: Failed Attempt By Rider is flagged, order unchanged', () => assert.deepEqual(polled('Failed Attempt By Rider'), [null, true]))
test('polled: Failed Attempt & Return to Branch is flagged, order unchanged', () => assert.deepEqual(polled('Failed Attempt & Return to Branch'), [null, true]))
test('polled: Cancelled is cancelled', () => assert.deepEqual(polled('Cancelled'), ['CANCELLED', false]))
test('polled: Return to Vendor is cancelled', () => assert.deepEqual(polled('Return to Vendor'), ['CANCELLED', false]))
test('polled: Delivered to Vendor is cancelled, never delivered', () => assert.deepEqual(polled('Delivered to Vendor'), ['CANCELLED', false]))
test('polled: the table has the eleven dashboard words and the five live get_order_details words', () => assert.equal(Object.keys(PND_POLLED_STATUS).length, 16))

test('polled: casing, spacing, underscores and & spacing are tolerated; the label is the raw word', () => {
  assert.deepEqual(polled('  sent   for delivery '), ['SHIPPED', false])
  assert.deepEqual(polled('DELIVERED_TO_VENDOR'), ['CANCELLED', false])
  assert.deepEqual(polled('failed attempt&return to branch'), [null, true])
  assert.equal(mapPndPolledStatus(' Delivered ').label, 'Delivered')
})

test('polled: an unknown, empty or non-string status is not mapped (the caller logs it only)', () => {
  assert.equal(mapPndPolledStatus('Something New'), null)
  assert.equal(mapPndPolledStatus('delivered please'), null)
  assert.equal(mapPndPolledStatus('out_for_delivery'), null)   // a webhook code, not a polled word
  assert.equal(mapPndPolledStatus(''), null)
  assert.equal(mapPndPolledStatus(undefined), null)
})

test('polled: the current status is data.status, else the latest status_logs entry', () => {
  // The shape of the saved doc's example (docs/reference/pickndrop-api/get-order-details-*.md).
  assert.equal(pndPolledCurrentStatus({ status: 'Open', status_logs: [{ timestamp: '2025-03-16 13:59:48.731005', status: 'Open', log: 'Order created' }] }), 'Open')
  assert.equal(pndPolledCurrentStatus({ status: '', status_logs: [
    { timestamp: '2026-01-02 09:00:00.000000', status: 'Sent for Delivery' },
    { timestamp: '2026-01-01 10:00:00.000000', status: 'Received' },
  ] }), 'Sent for Delivery')
  assert.equal(pndPolledCurrentStatus({ status_logs: [{ status: 'Open' }, { status: 'Received' }] }), 'Received')
  assert.equal(pndPolledCurrentStatus({ status: null, status_logs: [] }), null)
  assert.equal(pndPolledCurrentStatus(null), null)
})

test('polled: "Picked", the word the live dashboard shows after pickup, moves the order to SHIPPED', () => {
  assert.deepEqual(polled('Picked'), ['SHIPPED', false])
  assert.deepEqual(polled(' picked '), ['SHIPPED', false])
})

// The words the live get_order_details answers in `status` (live account, 2026-12-14).
test('polled: "Completed", the live word for delivered to the customer, is delivered', () => {
  assert.deepEqual(polled('Completed'), ['DELIVERED', false])
  // The record order DZ-1543778641-0001 (ZLI-1632) was stuck on.
  const d = { status: 'Completed', delivered_date: '2026-12-11 17:48:33.577585', status_logs: [
    { timestamp: '2026-12-11 17:48:33.563044', status: 'Completed', log: 'Order ZLI-1632 has been delivered to the customer.' },
    { timestamp: '2026-12-11 11:16:19.503986', status: 'Processing', log: 'dispatched to Rider' },
  ] }
  assert.equal(mapPndPolledStatus(pndPolledCurrentStatus(d)).stage, 'DELIVERED')
})
test('polled: the live in-transit words are shipped, never delivered', () => {
  assert.deepEqual(polled('Initiated'), ['SHIPPED', false])
  assert.deepEqual(polled('Processing'), ['SHIPPED', false])
  assert.deepEqual(polled('Re-Processing'), ['SHIPPED', false])
})
test('polled: the live "Failed Attempt" is flagged, order unchanged', () => assert.deepEqual(polled('Failed Attempt'), [null, true]))
test('polled: the live return words stay cancelled, never delivered', () => {
  assert.deepEqual(polled('Return To Vendor'), ['CANCELLED', false])
  assert.deepEqual(polled('Delivered To Vendor'), ['CANCELLED', false])
})
test('live tracking stage: the polled words are read before the substring match', () => {
  assert.equal(mapPndStatus('Completed'), STAGE.DELIVERED)
  assert.equal(mapPndStatus('Processing'), STAGE.SHIPPED)
  assert.equal(mapPndStatus('Delivered To Vendor'), -1)
  assert.equal(mapPndStatus('Open'), STAGE.CONFIRMED)
})
