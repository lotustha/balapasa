import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapFromTable } from './status-table.ts'

// An invented table in the shape of the webhook's PND_STATUS_MAP.
const TABLE = {
  fake_picked:    { mappedStatus: 'SHIPPED' },
  fake_waiting:   { mappedStatus: null },
  fake_delivered: { mappedStatus: 'DELIVERED' },
  fake_attempt:   { mappedStatus: null, emailKind: 'DELIVERY_ATTEMPT_FAILED' },
  fake_returned:  { mappedStatus: 'CANCELLED' },
}

test('a status in the table maps to its stage, with a readable label', () => {
  assert.deepEqual(mapFromTable('fake_picked', TABLE), { stage: 'SHIPPED', label: 'fake picked' })
  assert.deepEqual(mapFromTable('fake_delivered', TABLE), { stage: 'DELIVERED', label: 'fake delivered' })
  assert.deepEqual(mapFromTable('fake_waiting', TABLE), { stage: null, label: 'fake waiting' })
})

test('the lookup ignores case, spaces and dashes', () => {
  assert.equal(mapFromTable('Fake Picked', TABLE).stage, 'SHIPPED')
  assert.equal(mapFromTable(' FAKE-DELIVERED ', TABLE).stage, 'DELIVERED')
})

test('a failed attempt or a return is marked failed', () => {
  assert.deepEqual(mapFromTable('fake_attempt', TABLE), { stage: null, label: 'fake attempt', failed: true })
  assert.deepEqual(mapFromTable('fake_returned', TABLE), { stage: 'CANCELLED', label: 'fake returned', failed: true })
})

test('a status not in the table changes nothing', () => {
  assert.deepEqual(mapFromTable('something_new', TABLE), { stage: null, label: 'something new' })
  assert.deepEqual(mapFromTable('', TABLE), { stage: null, label: '' })
})
