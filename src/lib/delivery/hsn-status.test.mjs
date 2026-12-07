import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapHsnStatus, HSN_STATUS_GROUPS } from './hsn-status.ts'

// The 27 statuses Hello Service's live /statuses call answered (spec §4), in the spec's groups.
const NO_CHANGE = ['pending', 'assigned-for-pickup', 'pickup_rescheduled', 'unhold', 'unknown']
const SHIPPED = ['picked_up', 'received_warehouse', 'dispatched', 'in-transit', 'at-central-hub', 'in-destination-hub', 'rescheduled_delivery']
const DELIVERED = ['delivered']
const FLAGGED = [
  'partial_delivered', 'hold', 'damaged', 'exchanged', 'exchange_requested', 'cancel', 'return-requested',
  'follow-up-for-return', 'confirm-for-return', 'in-return-process', 'return-to-hub', 'return-processed',
  'returned', 'return-received-by-merchant',
]

test('the spec lists 27 distinct live statuses', () => {
  const all = [...NO_CHANGE, ...SHIPPED, ...DELIVERED, ...FLAGGED]
  assert.equal(all.length, 27)
  assert.equal(new Set(all).size, 27)
})

test('no-change statuses: no stage, not flagged', () => {
  for (const s of NO_CHANGE) assert.deepEqual(pick(mapHsnStatus(s)), { stage: null, flag: false }, s)
})

test('shipped statuses: SHIPPED, not flagged', () => {
  for (const s of SHIPPED) assert.deepEqual(pick(mapHsnStatus(s)), { stage: 'SHIPPED', flag: false }, s)
})

test("'delivered' is DELIVERED, not flagged", () => {
  assert.deepEqual(pick(mapHsnStatus('delivered')), { stage: 'DELIVERED', flag: false })
})

test('the flagged group: no stage, flagged for staff', () => {
  for (const s of FLAGGED) assert.deepEqual(pick(mapHsnStatus(s)), { stage: null, flag: true }, s)
  assert.deepEqual(mapHsnStatus('returned'), { stage: null, flag: true, label: 'returned' })
})

test('a status not in the list is flagged with the raw text as its label, never guessed', () => {
  assert.deepEqual(mapHsnStatus('something_new'), { stage: null, flag: true, label: 'something_new' })
  // Words that look like a known stage are still not guessed.
  assert.deepEqual(pick(mapHsnStatus('delivered_to_neighbour')), { stage: null, flag: true })
  assert.deepEqual(pick(mapHsnStatus('')), { stage: null, flag: true })
})

test('casing, spaces and dash/underscore variants of a known status map the same', () => {
  assert.deepEqual(pick(mapHsnStatus(' Delivered ')), { stage: 'DELIVERED', flag: false })
  assert.deepEqual(pick(mapHsnStatus('in_transit')), { stage: 'SHIPPED', flag: false })
  assert.deepEqual(pick(mapHsnStatus('Picked Up')), { stage: 'SHIPPED', flag: false })
})

test('known statuses get a readable label', () => {
  assert.equal(mapHsnStatus('in-transit').label, 'in transit')
  assert.equal(mapHsnStatus('picked_up').label, 'picked up')
})

test('the exported groups are exactly the spec groups', () => {
  assert.deepEqual(HSN_STATUS_GROUPS, { noChange: NO_CHANGE, shipped: SHIPPED, delivered: DELIVERED, flagged: FLAGGED })
})

function pick(r) { return { stage: r.stage, flag: r.flag } }
