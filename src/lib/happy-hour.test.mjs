import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseHappyHour, HAPPY_HOUR_DEFAULTS, happyHourWindow, happyHourPrice } from './happy-hour.ts'

test('off unless switched on; bad values fall back', () => {
  assert.equal(HAPPY_HOUR_DEFAULTS.enabled, false)
  assert.deepEqual(parseHappyHour(null), HAPPY_HOUR_DEFAULTS)
  assert.deepEqual(parseHappyHour('not json'), HAPPY_HOUR_DEFAULTS)
  const c = parseHappyHour(JSON.stringify({ enabled: true, start: '18:00', end: '20:30', percent: 15, days: [5, 6], categoryIds: ['c1', 7] }))
  assert.deepEqual(c, { enabled: true, start: '18:00', end: '20:30', percent: 15, days: [5, 6], categoryIds: ['c1'] })
  assert.equal(parseHappyHour(JSON.stringify({ enabled: true, percent: 95 })).percent, 50)
  assert.equal(parseHappyHour(JSON.stringify({ enabled: true, percent: 0 })).percent, 1)
  assert.equal(parseHappyHour(JSON.stringify({ enabled: true, start: '25:00' })).start, HAPPY_HOUR_DEFAULTS.start)
})

// Nepal is UTC+05:45 all year. 18:00 NPT = 12:15 UTC.
const on = { ...HAPPY_HOUR_DEFAULTS, enabled: true, start: '18:00', end: '20:00', days: [0, 1, 2, 3, 4, 5, 6] }

test('inside the window today (Nepal time): its start and end', () => {
  const w = happyHourWindow(on, new Date('2026-12-10T13:00:00Z')) // 18:45 NPT
  assert.equal(w?.start.toISOString(), '2026-12-10T12:15:00.000Z')
  assert.equal(w?.end.toISOString(), '2026-12-10T14:15:00.000Z')
})

test('outside the window, switched off, or not a chosen day: none', () => {
  assert.equal(happyHourWindow(on, new Date('2026-12-10T12:00:00Z')), null) // 17:45 NPT
  assert.equal(happyHourWindow(on, new Date('2026-12-10T14:15:00Z')), null) // 20:00 NPT, end is exclusive
  assert.equal(happyHourWindow({ ...on, enabled: false }, new Date('2026-12-10T13:00:00Z')), null)
  // 2026-12-10 is a Thursday (4) in Nepal.
  assert.equal(happyHourWindow({ ...on, days: [5, 6] }, new Date('2026-12-10T13:00:00Z')), null)
})

test('a window past midnight belongs to the day it started', () => {
  const late = { ...on, start: '22:00', end: '01:00', days: [4] } // Thursday night
  const w = happyHourWindow(late, new Date('2026-12-10T19:00:00Z')) // Fri 00:45 NPT
  assert.equal(w?.start.toISOString(), '2026-12-10T16:15:00.000Z')
  assert.equal(w?.end.toISOString(), '2026-12-10T19:15:00.000Z')
})

test('the happy-hour price: percent off, whole rupees, never below 1', () => {
  assert.equal(happyHourPrice(2000, 10), 1800)
  assert.equal(happyHourPrice(999, 15), 849)
  assert.equal(happyHourPrice(1, 50), 1)
})
