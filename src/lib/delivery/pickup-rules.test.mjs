import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickupDecision, PICKUP_REPEAT_MINUTES, lastPickupRequestAt, withPickupRequest, summarisePickup, PICKUP_MODE } from './pickup-rules.ts'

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

// One row per partner, as requestPickup answers when no provider is named.
const row = over => ({ provider: 'PICKNDROP', label: 'Pick & Drop', waitingCount: 2, ok: true, message: 'Pickup notification created successfully.', automatic: false, ...over })

test('summarisePickup adds up the waiting parcels of every partner', () => {
  const s = summarisePickup([
    row({}),
    row({ provider: 'HELLOSERVICE', label: 'Hello Service', waitingCount: 3, automatic: true }),
    row({ provider: 'PATHAO', label: 'Pathao', waitingCount: 0, ok: false, automatic: true, skipped: 'nothing-waiting' }),
  ])
  assert.equal(s.totalWaiting, 5)
  assert.equal(summarisePickup([]).totalWaiting, 0)
})

test('summarisePickup: every partner automatic', () => {
  const s = summarisePickup([
    row({ provider: 'HELLOSERVICE', label: 'Hello Service', waitingCount: 1, automatic: true, message: 'Hello Service collects booked parcels on its own. A note was added to 1 parcel.' }),
    row({ provider: 'PATHAO', label: 'Pathao', waitingCount: 4, automatic: true, message: 'Pathao sends a rider when you book.' }),
  ])
  assert.equal(s.allAutomatic, true)
  assert.equal(s.ok, true)
  assert.equal(s.totalWaiting, 5)
  assert.equal(s.message, 'Hello Service: Hello Service collects booked parcels on its own. A note was added to 1 parcel. Pathao: Pathao sends a rider when you book.')
})

test('summarisePickup: mixed, one partner requested, one failed, one with nothing waiting', () => {
  const s = summarisePickup([
    row({}),
    row({ provider: 'HELLOSERVICE', label: 'Hello Service', ok: false, automatic: true, message: 'HSN addComment 500: failed' }),
    row({ provider: 'PATHAO', label: 'Pathao', waitingCount: 0, ok: false, automatic: true, skipped: 'nothing-waiting', message: 'No Pathao parcel is waiting for pickup.' }),
  ])
  assert.equal(s.allAutomatic, false)
  assert.equal(s.totalWaiting, 4)
  assert.equal(s.ok, false, 'a real failure is not ok')
  // A partner with nothing waiting is left out of the message.
  assert.equal(s.message, 'Pick & Drop: Pickup notification created successfully. Hello Service: HSN addComment 500: failed')
})

test('summarisePickup: nothing waiting anywhere says so', () => {
  const s = summarisePickup([row({ waitingCount: 0, ok: false, skipped: 'nothing-waiting' })])
  assert.deepEqual(s, { totalWaiting: 0, allAutomatic: false, ok: false, message: 'No parcel is waiting for pickup.' })
  assert.deepEqual(summarisePickup([]), { totalWaiting: 0, allAutomatic: false, ok: false, message: 'No parcel is waiting for pickup.' })
})

test('a refusal by the 30-minute rule is not a failure', () => {
  const s = summarisePickup([row({ ok: false, skipped: 'recently-requested', message: 'A pickup was requested less than 30 minutes ago.' })])
  assert.equal(s.ok, true)
  assert.equal(s.message, 'Pick & Drop: A pickup was requested less than 30 minutes ago.')
})

test('each partner says how its pickup works', () => {
  assert.deepEqual(PICKUP_MODE.PICKNDROP, { automatic: false, sendsRequest: true })
  assert.deepEqual(PICKUP_MODE.HELLOSERVICE, { automatic: true, sendsRequest: true })
  assert.deepEqual(PICKUP_MODE.PATHAO, { automatic: true, sendsRequest: false })
})
