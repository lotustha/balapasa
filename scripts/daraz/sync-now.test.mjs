import test from 'node:test'
import assert from 'node:assert/strict'
import { SYNC_NOW_GAP_MS, syncNowRefusal, syncNowNextAt } from './sync-now.mjs'

const ok = { connectionStatus: 'CONNECTED', shopStatus: 'ACTIVE', vendorStatus: 'ACTIVE', shopBanned: false, vendorBanned: false, catalogSync: true, isHouse: false }

test('a connected, active shop with catalog copy on may sync', () => {
  assert.equal(syncNowRefusal(ok), null)
})

test('each reason a shop may not sync has its own words', () => {
  assert.match(syncNowRefusal({ ...ok, isHouse: true }), /website job/)
  assert.match(syncNowRefusal({ ...ok, connectionStatus: null }), /Connect this shop to Daraz first/)
  assert.match(syncNowRefusal({ ...ok, connectionStatus: 'DISCONNECTED' }), /Connect this shop to Daraz first/)
  assert.match(syncNowRefusal({ ...ok, connectionStatus: 'REAUTH_NEEDED' }), /reconnected/)
  assert.match(syncNowRefusal({ ...ok, shopBanned: true }), /cannot be synced/)
  assert.match(syncNowRefusal({ ...ok, vendorBanned: true }), /cannot be synced/)
  assert.match(syncNowRefusal({ ...ok, shopStatus: 'ARCHIVED' }), /cannot be synced/)
  assert.match(syncNowRefusal({ ...ok, vendorStatus: 'PENDING' }), /cannot be synced/)
  assert.match(syncNowRefusal({ ...ok, catalogSync: false }), /switched off/)
})

test('one sync per hour per shop: the next allowed time, or null when it is allowed now', () => {
  const now = new Date('2026-12-11T10:00:00Z')
  assert.equal(SYNC_NOW_GAP_MS, 60 * 60 * 1000)
  assert.equal(syncNowNextAt(null, now), null)
  assert.equal(syncNowNextAt(new Date('2026-12-11T08:59:59Z'), now), null)
  assert.equal(syncNowNextAt(new Date('2026-12-11T09:00:00Z'), now), null)
  assert.deepEqual(syncNowNextAt(new Date('2026-12-11T09:30:00Z'), now), new Date('2026-12-11T10:30:00Z'))
  // A bad stored value never locks a shop out.
  assert.equal(syncNowNextAt(new Date('nope'), now), null)
})
