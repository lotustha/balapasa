import test from 'node:test'
import assert from 'node:assert/strict'
import { syncable } from './connections.mjs'

const ok = { connectionStatus: 'CONNECTED', shopStatus: 'ACTIVE', vendorStatus: 'ACTIVE' }

test('a connected, active shop of an active vendor is synced', () => {
  assert.equal(syncable(ok), true)
})

test('a connection that needs re-authorizing or is disconnected is not synced', () => {
  assert.equal(syncable({ ...ok, connectionStatus: 'REAUTH_NEEDED' }), false)
  assert.equal(syncable({ ...ok, connectionStatus: 'DISCONNECTED' }), false)
})

test('a paused or archived shop is not synced', () => {
  assert.equal(syncable({ ...ok, shopStatus: 'PAUSED' }), false)
  assert.equal(syncable({ ...ok, shopStatus: 'ARCHIVED' }), false)
})

test('a vendor that is suspended, pending or rejected is not synced', () => {
  for (const vendorStatus of ['SUSPENDED', 'PENDING', 'REJECTED']) assert.equal(syncable({ ...ok, vendorStatus }), false)
})
