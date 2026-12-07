import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickupDecision, PICKUP_REPEAT_MINUTES, lastPickupRequestAt, withPickupRequest } from './pickup-rules.ts'

test('the request is kept in the account extra beside its other settings', () => {
  const at = new Date('2026-12-07T10:00:00Z')
  const extra = withPickupRequest({ pickupBranch: 'FAKE HUB' }, at, 'FAKE Staff')
  assert.deepEqual(extra, { pickupBranch: 'FAKE HUB', lastPickupRequestAt: '2026-12-07T10:00:00.000Z', lastPickupRequestBy: 'FAKE Staff' })
  assert.equal(lastPickupRequestAt(extra)?.getTime(), at.getTime())
  assert.deepEqual(withPickupRequest(null, at, 'x'), { lastPickupRequestAt: at.toISOString(), lastPickupRequestBy: 'x' })
  for (const bad of [null, undefined, [], {}, { lastPickupRequestAt: 5 }, { lastPickupRequestAt: 'nonsense' }]) assert.equal(lastPickupRequestAt(bad), null)
})

const now = new Date('2026-12-07T10:00:00Z')
const ago = minutes => new Date(now.getTime() - minutes * 60_000)
const ask = over => pickupDecision({ waitingCount: 3, lastRequestedAt: null, now, force: false, ...over })

test('nothing waiting is refused, even with force', () => {
  assert.deepEqual(ask({ waitingCount: 0 }), { allow: false, reason: 'nothing-waiting' })
  assert.deepEqual(ask({ waitingCount: 0, force: true, lastRequestedAt: ago(5) }), { allow: false, reason: 'nothing-waiting' })
})

test('parcels waiting and never requested is allowed', () => {
  assert.deepEqual(ask({}), { allow: true })
})

test('a repeat within 30 minutes is refused unless forced', () => {
  assert.equal(PICKUP_REPEAT_MINUTES, 30)
  assert.deepEqual(ask({ lastRequestedAt: ago(10) }), { allow: false, reason: 'recently-requested' })
  assert.deepEqual(ask({ lastRequestedAt: ago(10), force: true }), { allow: true })
})

test('a request 31 minutes ago, or exactly 30, is allowed again', () => {
  assert.deepEqual(ask({ lastRequestedAt: ago(31) }), { allow: true })
  assert.deepEqual(ask({ lastRequestedAt: ago(30) }), { allow: true })
})
