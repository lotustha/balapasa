import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  warnDecision, reconcileDue, tickFresh, tickAge, TICK_KEY, TICK_FRESH_MINUTES, TICK_SWITCH_MINUTES, RECONCILE_KEY,
} from './tick-rules.ts'

// Rs 500 floor, Rs 1,500 warn level, in paisa.
const s = { floorPaisa: 50_000, warnPaisa: 150_000 }
const then = new Date('2026-12-01T00:00:00Z')
const min = 60_000

test('the stamp key and the two windows', () => {
  assert.equal(TICK_KEY, 'VENDOR_TICK_AT')
  assert.equal(TICK_FRESH_MINUTES, 60)
  assert.equal(TICK_SWITCH_MINUTES, 30)
  assert.match(RECONCILE_KEY, /^VENDOR_/)
})

test('under the warn level and never warned: warn', () => {
  assert.equal(warnDecision({ availablePaisa: 100_000, lowWarnedAt: null }, s), 'warn')
  assert.equal(warnDecision({ availablePaisa: 149_999, lowWarnedAt: null, stopNoticedAt: null }, s), 'warn')
})

test('under the warn level and already warned: nothing', () => {
  assert.equal(warnDecision({ availablePaisa: 100_000, lowWarnedAt: then }, s), null)
  // Back up from the floor but still under the warn level: no second low-credit mail.
  assert.equal(warnDecision({ availablePaisa: 100_000, lowWarnedAt: then, stopNoticedAt: then }, s), null)
})

test('at the floor and warned: the stop notice once', () => {
  assert.equal(warnDecision({ availablePaisa: 50_000, lowWarnedAt: then, stopNoticedAt: null }, s), 'stop-notice')
  assert.equal(warnDecision({ availablePaisa: 50_000, lowWarnedAt: then }, s), 'stop-notice')
  assert.equal(warnDecision({ availablePaisa: 50_000, lowWarnedAt: then, stopNoticedAt: then }, s), null)
  assert.equal(warnDecision({ availablePaisa: -2_000, lowWarnedAt: then, stopNoticedAt: then }, s), null)
})

test('at the floor and never warned: the stop notice, not a low-credit mail as well', () => {
  assert.equal(warnDecision({ availablePaisa: 0, lowWarnedAt: null, stopNoticedAt: null }, s), 'stop-notice')
})

test('back above the warn level: rearm', () => {
  assert.equal(warnDecision({ availablePaisa: 150_000, lowWarnedAt: then }, s), 'rearm')
  assert.equal(warnDecision({ availablePaisa: 900_000, lowWarnedAt: then, stopNoticedAt: then }, s), 'rearm')
  assert.equal(warnDecision({ availablePaisa: 900_000, lowWarnedAt: null, stopNoticedAt: then }, s), 'rearm')
  assert.equal(warnDecision({ availablePaisa: 900_000, lowWarnedAt: null, stopNoticedAt: null }, s), null)
})

test('reconciliation is due once per Nepal day after two in the morning', () => {
  // 01:59 in Kathmandu on 3 December is 20:14 UTC on 2 December.
  assert.equal(reconcileDue(null, new Date('2026-12-02T20:14:00Z')), false)
  assert.equal(reconcileDue('2026-12-02', new Date('2026-12-02T20:14:00Z')), false)
  // 02:00 in Kathmandu on 3 December.
  assert.equal(reconcileDue(null, new Date('2026-12-02T20:15:00Z')), true)
  assert.equal(reconcileDue('2026-12-02', new Date('2026-12-02T20:15:00Z')), true)
  assert.equal(reconcileDue('2026-12-03', new Date('2026-12-02T20:15:00Z')), false)
  // 23:50 in Kathmandu on 3 December, already run that day.
  assert.equal(reconcileDue('2026-12-03', new Date('2026-12-03T18:05:00Z')), false)
  assert.equal(reconcileDue('nonsense', new Date('2026-12-03T18:05:00Z')), true)
})

test('a stamp 59 minutes old is fresh for the scope and one 61 minutes old is not', () => {
  const now = new Date('2026-12-03T10:00:00Z')
  assert.equal(tickFresh(new Date(now.getTime() - 59 * min).toISOString(), now, TICK_FRESH_MINUTES), true)
  assert.equal(tickFresh(new Date(now.getTime() - 61 * min).toISOString(), now, TICK_FRESH_MINUTES), false)
  assert.equal(tickFresh(now.toISOString(), now, TICK_FRESH_MINUTES), true)
})

test('a stamp 31 minutes old does not allow the switch on', () => {
  const now = new Date('2026-12-03T10:00:00Z')
  assert.equal(tickFresh(new Date(now.getTime() - 31 * min).toISOString(), now, TICK_SWITCH_MINUTES), false)
  assert.equal(tickFresh(new Date(now.getTime() - 29 * min).toISOString(), now, TICK_SWITCH_MINUTES), true)
})

test('no stamp, an empty one and nonsense are not fresh', () => {
  const now = new Date('2026-12-03T10:00:00Z')
  for (const stamp of [undefined, null, '', '   ', 'nonsense', '5', 'true', '2026-13-45T99:00:00Z']) {
    assert.equal(tickFresh(stamp, now, TICK_FRESH_MINUTES), false, String(stamp))
  }
  // A stamp far in the future is a wrong clock, not a running job.
  assert.equal(tickFresh(new Date(now.getTime() + 3 * 3_600_000).toISOString(), now, TICK_FRESH_MINUTES), false)
})

test('the age reads never, minutes, hours', () => {
  const now = new Date('2026-12-03T10:00:00Z')
  const ago = ms => new Date(now.getTime() - ms).toISOString()
  assert.equal(tickAge(null, now), 'never')
  assert.equal(tickAge(undefined, now), 'never')
  assert.equal(tickAge('nonsense', now), 'never')
  assert.equal(tickAge(ago(20_000), now), 'less than a minute ago')
  assert.equal(tickAge(ago(1 * min), now), '1 minute ago')
  assert.equal(tickAge(ago(4 * min), now), '4 minutes ago')
  assert.equal(tickAge(ago(59 * min), now), '59 minutes ago')
  assert.equal(tickAge(ago(60 * min), now), '1 hour ago')
  assert.equal(tickAge(ago(3 * 60 * min + 20 * min), now), '3 hours ago')
  assert.equal(tickAge(ago(50 * 60 * min), now), '2 days ago')
})

test('the switch refusal names the deadline job and the deployment note', async () => {
  const { TICK_STALE_TEXT } = await import('./tick-rules.ts')
  assert.equal(TICK_STALE_TEXT, 'The deadline job has not run in the last 30 minutes. Add its cron line first (see the deployment note).')
})
