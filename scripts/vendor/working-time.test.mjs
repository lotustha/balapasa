import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isWorkingDay, workingHoursBetween, addWorkingHours, addWorkingDays } from './working-time.mjs'

// An instant given as Nepal wall-clock time (UTC+5:45). December 2026: the 3rd is a Thursday.
const npt = (day, hour, minute = 0) => new Date(Date.UTC(2026, 11, day, hour, minute) - (5 * 60 + 45) * 60_000)

test('a Saturday and a listed date are not working days; other days are', () => {
  assert.equal(isWorkingDay('2026-12-05', []), false) // Saturday
  assert.equal(isWorkingDay('2026-12-06', []), true) // Sunday
  assert.equal(isWorkingDay('2026-12-04', ['2026-12-04']), false)
  assert.equal(isWorkingDay('2026-12-04', ['2026-12-25']), true)
})

test('an order placed Friday 18:00 Nepal time is due Sunday 18:00 after 24 working hours', () => {
  assert.equal(addWorkingHours(npt(4, 18), 24, []).toISOString(), npt(6, 18).toISOString())
})

test('a listed holiday is skipped like a Saturday', () => {
  assert.equal(addWorkingHours(npt(4, 18), 24, ['2026-12-06']).toISOString(), npt(7, 18).toISOString())
  assert.equal(workingHoursBetween(npt(4, 18), npt(7, 10), ['2026-12-06']), 16)
})

test('Friday 18:00 to Sunday 10:00 is 16 working hours', () => {
  assert.equal(workingHoursBetween(npt(4, 18), npt(6, 10), []), 16)
})

test('Monday 09:00 to Monday 15:00 is 6 hours', () => {
  assert.equal(workingHoursBetween(npt(7, 9), npt(7, 15), []), 6)
  assert.equal(workingHoursBetween(npt(7, 9), npt(7, 9, 30), []), 0.5)
})

test('three working days from Thursday noon end on Monday noon', () => {
  assert.equal(addWorkingDays(npt(3, 12), 3, []).toISOString(), npt(7, 12).toISOString())
})

test('the day boundary is Nepal midnight, not UTC', () => {
  // Saturday 03:00 Nepal time is still Friday 21:15 UTC: it does not count.
  assert.equal(workingHoursBetween(npt(5, 0), npt(5, 3), []), 0)
  // Friday 23:00 to Saturday 01:00 Nepal time: only the hour before Nepal midnight counts.
  assert.equal(workingHoursBetween(npt(4, 23), npt(5, 1), []), 1)
  // Starting on a Saturday, the clock starts at Sunday 00:00 Nepal time.
  assert.equal(addWorkingHours(npt(5, 10), 2, []).toISOString(), npt(6, 2).toISOString())
})

test('an end before the start is zero', () => {
  assert.equal(workingHoursBetween(npt(7, 15), npt(7, 9), []), 0)
  assert.equal(workingHoursBetween(npt(7, 9), npt(7, 9), []), 0)
})

test('times may be given as Date or epoch milliseconds, and the answer is a Date', () => {
  const at = addWorkingHours(npt(7, 9).getTime(), 6, [])
  assert.ok(at instanceof Date)
  assert.equal(at.toISOString(), npt(7, 15).toISOString())
  assert.equal(workingHoursBetween(npt(7, 9).getTime(), npt(7, 15).getTime(), []), 6)
})

test('two years of holidays do not hang: the walk gives up and throws', () => {
  const all = []
  for (let t = Date.UTC(2026, 11, 1); t < Date.UTC(2029, 0, 1); t += 86_400_000) all.push(new Date(t).toISOString().slice(0, 10))
  assert.throws(() => addWorkingHours(npt(3, 12), 24, all))
})
