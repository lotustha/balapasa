import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as modes from './shop-modes.ts'
import * as state from './shop-state.ts'
import * as face from './shop-face.ts'
import * as site from '../site-mode.ts'
import { addWorkingHours, workingHoursBetween } from '../../../scripts/vendor/working-time.mjs'

const {
  HOLIDAY_MAX_DAYS, HOLIDAY_COOLDOWN_DAYS, HOLIDAY_YEAR_MAX_DAYS,
  VENDOR_MAINTENANCE_HOURS, VENDOR_MAINTENANCE_WINDOW_DAYS, VENDOR_MAINTENANCE_REST_HOURS,
  HOLIDAY_REFUSALS, MAINTENANCE_REFUSALS, HOLD_REFUSAL,
  heldDays, heldDaysBetween, validateHoliday, holidayStartRefusal, orderCutoff, endHoliday,
  validateMaintenanceOn, maintenanceHoursLeft, maintenanceHoursUsed,
} = modes
const { shopMode, shopBoundaries, holidayAnnouncement, HOLIDAY_ANNOUNCE_DAYS } = state

const root = fileURLToPath(new URL('../../../', import.meta.url))
const read = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

// Nepal time is UTC+5:45: 00:00 on a Nepal day is 18:15 UTC the day before.
const nepal = local => new Date(Date.parse(`${local}:00Z`) - (5 * 60 + 45) * 60_000)
const H = 3_600_000
const holiday = { holidayStart: '2027-10-06', holidayEnd: '2027-10-16' }
const row = (startDay, endDay, cancelledAt = null) => ({ startDay, endDay, cancelledAt })

test('the exact numbers and sentences other code depends on', () => {
  assert.deepEqual(
    [HOLIDAY_MAX_DAYS, HOLIDAY_COOLDOWN_DAYS, HOLIDAY_YEAR_MAX_DAYS, HOLIDAY_ANNOUNCE_DAYS],
    [30, 7, 60, 7],
  )
  assert.deepEqual([VENDOR_MAINTENANCE_HOURS, VENDOR_MAINTENANCE_WINDOW_DAYS, VENDOR_MAINTENANCE_REST_HOURS], [72, 7, 24])
  assert.equal(HOLIDAY_REFUSALS.running, 'Your holiday has started. End it first to change it.')
  assert.equal(MAINTENANCE_REFUSALS.shortFixes, 'Maintenance is for short fixes. To close for longer, schedule a holiday.')
  assert.equal(MAINTENANCE_REFUSALS.onHoliday, 'Your shop is already closed for your holiday.')
  assert.equal(HOLD_REFUSAL, 'Bala Pasa has closed this shop. Contact us to reopen it.')
})

// ── What is in effect ────────────────────────────────────────────────────────

test('a holiday is in effect from 00:00 on its first day to 24:00 on its last, Nepal time', () => {
  assert.equal(shopMode(holiday, nepal('2027-10-05T23:59')).mode, null)
  assert.deepEqual(shopMode(holiday, nepal('2027-10-06T00:00')), { mode: 'holiday', until: '2027-10-17', adminHold: false, beforeHoliday: false, upcoming: null })
  assert.equal(shopMode(holiday, nepal('2027-10-16T23:59')).mode, 'holiday')
  assert.equal(shopMode(holiday, nepal('2027-10-17T00:00')).mode, null)
  assert.equal(shopMode(holiday, nepal('2027-10-17T00:00')).upcoming, null)
})

test('an admin hold has no end and a vendor maintenance ends at its maintenanceUntil', () => {
  const since = nepal('2027-03-01T10:00')
  const hold = { maintenanceBy: 'ADMIN', maintenanceSince: since, maintenanceUntil: null }
  assert.deepEqual(shopMode(hold, nepal('2029-01-01T00:00')), { mode: 'maintenance', until: null, adminHold: true, beforeHoliday: false, upcoming: null })
  const own = { maintenanceBy: 'VENDOR', maintenanceSince: since, maintenanceUntil: nepal('2027-03-02T10:00') }
  assert.equal(shopMode(own, nepal('2027-03-02T09:59')).mode, 'maintenance')
  assert.equal(shopMode(own, nepal('2027-03-02T09:59')).adminHold, false)
  assert.equal(shopMode(own, nepal('2027-03-02T10:00')).mode, null)
  // A vendor maintenance with no end is not one (it could never expire).
  assert.equal(shopMode({ maintenanceBy: 'VENDOR', maintenanceSince: since, maintenanceUntil: null }, since).mode, null)
})

test('the order is admin hold, then holiday, then vendor maintenance', () => {
  const at = nepal('2027-10-08T12:00')
  const own = { maintenanceBy: 'VENDOR', maintenanceSince: at, maintenanceUntil: new Date(at.getTime() + 10 * H) }
  assert.deepEqual(shopMode({ ...holiday, ...own }, at), { mode: 'holiday', until: '2027-10-17', adminHold: false, beforeHoliday: false, upcoming: null })
  const held = shopMode({ ...holiday, maintenanceBy: 'ADMIN', maintenanceSince: at }, at)
  assert.equal(held.mode, 'maintenance')
  assert.equal(held.adminHold, true)
  assert.equal(held.until, null)
})

test('before piece 4 the order cutoff is the holiday start', () => {
  assert.equal(orderCutoff('2027-10-06', null, []).getTime(), nepal('2027-10-06T00:00').getTime())
  assert.equal(orderCutoff('2027-10-06', null, ['2027-10-05']).getTime(), nepal('2027-10-06T00:00').getTime())
})

test('the order cutoff walks back through working time: Saturdays and listed days do not count', () => {
  // 6 October 2027 is a Wednesday. 24 hours to accept and 3 days to hand over are 4 working days.
  const w = { acceptHours: 24, handoverDays: 3 }
  // Back from Wed 6th 00:00: Tue 5, Mon 4, Sun 3, (Sat 2 skipped), Fri 1 -> Fri 1 October 00:00.
  assert.equal(orderCutoff('2027-10-06', w, []).getTime(), nepal('2027-10-01T00:00').getTime())
  // With Monday the 4th a listed holiday, one more working day back: Thu 30 September 00:00.
  assert.equal(orderCutoff('2027-10-06', w, ['2027-10-04']).getTime(), nepal('2027-09-30T00:00').getTime())
  // A part of a day lands inside the day.
  assert.equal(orderCutoff('2027-10-06', { acceptHours: 6, handoverDays: 0 }, []).getTime(), nepal('2027-10-05T18:00').getTime())
})

test('an order placed after a holiday is scheduled can never be due inside it', () => {
  // The same answer as piece 4's own working time, for many settings and starts.
  const lists = [[], ['2027-10-04'], ['2027-10-01', '2027-10-03', '2027-10-04', '2027-10-05']]
  for (const holidays of lists) {
    for (const start of ['2027-10-06', '2027-10-03', '2027-10-04', '2027-12-26', '2028-03-01']) {
      for (const w of [{ acceptHours: 24, handoverDays: 3 }, { acceptHours: 12, handoverDays: 1 }, { acceptHours: 48, handoverDays: 5 }, { acceptHours: 1, handoverDays: 0 }]) {
        const cutoff = orderCutoff(start, w, holidays)
        const startAt = nepal(`${start}T00:00`).getTime()
        const latest = placed => addWorkingHours(addWorkingHours(placed, w.acceptHours, holidays), w.handoverDays * 24, holidays).getTime()
        // The last order before the cutoff is due before the holiday. One placed at the cutoff has
        // no working time left before it (it is due at the start, or at the end of the last
        // working day before a Saturday or a listed day that runs up to the start).
        assert.ok(latest(new Date(cutoff.getTime() - 60_000)) < startAt, `${start} ${JSON.stringify(w)} before`)
        assert.equal(workingHoursBetween(new Date(latest(cutoff)), new Date(startAt), holidays), 0, `${start} ${JSON.stringify(w)} at`)
        assert.ok(workingHoursBetween(new Date(latest(new Date(cutoff.getTime() - 3_600_000))), new Date(startAt), holidays) > 0)
        assert.ok(cutoff.getTime() < startAt)
      }
    }
  }
})

test('an order placed the day before a holiday is refused', () => {
  const cutoff = orderCutoff('2027-10-06', { acceptHours: 24, handoverDays: 3 }, [])
  const facts = { ...holiday, holidayCutoff: cutoff }
  assert.equal(shopMode(facts, nepal('2027-10-05T12:00')).mode, 'holiday')
  assert.equal(shopMode(facts, nepal('2027-09-30T23:59')).mode, null)
})

test('past the cutoff and before the start the shop is closed with reason holiday and beforeHoliday', () => {
  const facts = { ...holiday, holidayCutoff: nepal('2027-10-01T00:00') }
  assert.deepEqual(shopMode(facts, nepal('2027-09-30T23:59')), {
    mode: null, until: null, adminHold: false, beforeHoliday: false, upcoming: { start: '2027-10-06', end: '2027-10-16' },
  })
  assert.deepEqual(shopMode(facts, nepal('2027-10-01T00:00')), {
    mode: 'holiday', until: '2027-10-17', adminHold: false, beforeHoliday: true, upcoming: { start: '2027-10-06', end: '2027-10-16' },
  })
  // Once it has begun it is an ordinary holiday.
  assert.equal(shopMode(facts, nepal('2027-10-06T00:00')).beforeHoliday, false)
  // With no cutoff the shop stays open until the first day.
  assert.equal(shopMode(holiday, nepal('2027-10-05T23:59')).mode, null)
})

test('a holiday more than 7 days ahead is not announced, and at 7 days it is', () => {
  const up = { start: '2027-10-06', end: '2027-10-16' }
  assert.equal(holidayAnnouncement('SEED Gadget House', up, nepal('2027-09-28T23:59')), null)
  assert.equal(
    holidayAnnouncement('SEED Gadget House', up, nepal('2027-09-29T00:00')),
    'SEED Gadget House will be on holiday from Wednesday 6 October to Saturday 16 October.',
  )
  assert.equal(holidayAnnouncement('SEED Gadget House', up, nepal('2027-10-05T23:59')).startsWith('SEED Gadget House will be'), true)
  assert.equal(holidayAnnouncement('SEED Gadget House', up, nepal('2027-10-06T00:00')), null)
  assert.equal(holidayAnnouncement('SEED Gadget House', null, nepal('2027-10-01T00:00')), null)
  assert.equal(holidayAnnouncement('', up, nepal('2027-10-01T00:00')).startsWith('This shop will be'), true)
})

test("the boundaries are the first day's midnight, the day after the last, the cutoff when set, and a vendor maintenance's until", () => {
  const cutoff = nepal('2027-10-01T00:00')
  const until = nepal('2027-09-20T08:30')
  const times = shopBoundaries({ ...holiday, holidayCutoff: cutoff, maintenanceBy: 'VENDOR', maintenanceSince: nepal('2027-09-19T08:30'), maintenanceUntil: until })
  assert.deepEqual(times.map(t => t.toISOString()), [until, cutoff, nepal('2027-10-06T00:00'), nepal('2027-10-17T00:00')].map(t => t.toISOString()))
  assert.deepEqual(shopBoundaries({}), [])
  // An admin hold changes only when the admin writes.
  assert.deepEqual(shopBoundaries({ maintenanceBy: 'ADMIN', maintenanceSince: until, maintenanceUntil: null }), [])
  assert.equal(shopBoundaries(holiday).length, 2)
})

// ── Holiday limits ───────────────────────────────────────────────────────────

const today = nepal('2027-09-20T10:00')   // Nepal day 2027-09-20
const check = (start, end, over = {}) => validateHoliday({ start, end }, { now: today, current: {}, history: [], ...over })

test('a holiday cannot start today', () => {
  assert.deepEqual(check('2027-09-20', '2027-09-22'), { error: HOLIDAY_REFUSALS.past })
  assert.deepEqual(check('2027-09-19', '2027-09-22'), { error: HOLIDAY_REFUSALS.past })
  assert.deepEqual(check('2027-09-21', '2027-09-22'), { start: '2027-09-21', end: '2027-09-22' })
  // Late in the evening abroad it is already tomorrow in Nepal.
  assert.deepEqual(validateHoliday({ start: '2027-09-21', end: '2027-09-21' }, { now: new Date('2027-09-20T18:15:00Z'), current: {}, history: [] }), { error: HOLIDAY_REFUSALS.past })
})

test('dates that are not dates are refused first', () => {
  for (const input of [null, {}, { start: '2027-09-21' }, { start: '21/09/2027', end: '2027-09-22' }, { start: '2027-02-30', end: '2027-03-01' }, { start: 20270921, end: 20270922 }]) {
    assert.deepEqual(validateHoliday(input, { now: today, current: {}, history: [] }), { error: HOLIDAY_REFUSALS.badDate })
  }
})

test('31 days are refused, 30 accepted', () => {
  assert.deepEqual(check('2027-10-01', '2027-10-31'), { error: HOLIDAY_REFUSALS.tooLong })
  assert.deepEqual(check('2027-10-01', '2027-10-30'), { start: '2027-10-01', end: '2027-10-30' })
  assert.deepEqual(check('2027-10-02', '2027-10-01'), { error: HOLIDAY_REFUSALS.tooLong })
  assert.deepEqual(check('2027-10-01', '2027-10-01'), { start: '2027-10-01', end: '2027-10-01' })
})

test('a holiday 6 days after the last one ended is refused and 8 days after is accepted', () => {
  const history = [row('2027-09-01', '2027-09-15')]
  assert.deepEqual(check('2027-09-21', '2027-09-22', { history }), { error: HOLIDAY_REFUSALS.coolDown('Thursday 23 September') })
  assert.deepEqual(check('2027-09-22', '2027-09-23', { history }), { error: HOLIDAY_REFUSALS.coolDown('Thursday 23 September') })
  assert.deepEqual(check('2027-09-23', '2027-09-24', { history }), { start: '2027-09-23', end: '2027-09-24' })
})

test('ending early moves the cool-down to the real end', () => {
  // Planned to the 30th, ended on the 14th: the row's endDay is the 14th.
  const history = [row('2027-09-10', '2027-09-14')]
  assert.deepEqual(check('2027-09-22', '2027-09-23', { history }), { start: '2027-09-22', end: '2027-09-23' })
  assert.match(check('2027-09-21', '2027-09-23', { history }).error, /Wednesday 22 September/)
})

test('a removed holiday that never started counts for nothing', () => {
  const history = [row('2027-09-18', '2027-09-19', new Date('2027-09-10T00:00:00Z')), row('2027-11-01', '2027-11-30', new Date('2027-09-12T00:00:00Z'))]
  assert.deepEqual(check('2027-09-21', '2027-09-22', { history }), { start: '2027-09-21', end: '2027-09-22' })
  assert.equal(heldDays(history, '2027', '2027-12-31'), 0)
  // Nor does one that is planned and has not begun (the caller replaces it).
  assert.equal(heldDays([row('2027-10-01', '2027-10-10')], '2027', '2027-09-20'), 0)
  assert.deepEqual(check('2027-09-21', '2027-09-22', { history: [row('2027-10-01', '2027-10-10')] }), { start: '2027-09-21', end: '2027-09-22' })
})

test('60 days in a year: a holiday that would make 61 is refused', () => {
  const history = [row('2027-01-01', '2027-01-30'), row('2027-03-01', '2027-03-20')]   // 50 held
  assert.equal(heldDays(history, '2027', '2027-09-20'), 50)
  assert.deepEqual(check('2027-10-01', '2027-10-10', { history }), { start: '2027-10-01', end: '2027-10-10' })
  assert.deepEqual(check('2027-10-01', '2027-10-11', { history }), { error: HOLIDAY_REFUSALS.yearCap(10) })
  assert.equal(HOLIDAY_REFUSALS.yearCap(10), 'You have 10 holiday days left this year, of 60.')
  assert.equal(HOLIDAY_REFUSALS.yearCap(1), 'You have 1 holiday day left this year, of 60.')
  assert.equal(HOLIDAY_REFUSALS.yearCap(0), 'You have used all 60 holiday days of this year.')
})

test('the year counts days actually held, and a holiday across a new year counts each part in its own year', () => {
  // A 30-day plan ended after 5 days counts 5.
  assert.equal(heldDays([row('2027-02-01', '2027-02-05')], '2027', '2027-09-20'), 5)
  // A running one counts up to today.
  assert.equal(heldDays([row('2027-09-11', '2027-09-30')], '2027', '2027-09-20'), 10)
  const crossing = [row('2027-12-22', '2028-01-10')]
  assert.equal(heldDays(crossing, '2027', '2028-06-01'), 10)
  assert.equal(heldDays(crossing, '2028', '2028-06-01'), 10)
  // 55 held in 2027: a holiday from 27 December to 10 January puts 5 in 2027 and 10 in 2028.
  const history = [row('2027-01-01', '2027-01-30'), row('2027-03-01', '2027-03-25')]
  assert.deepEqual(check('2027-12-27', '2028-01-10', { history }), { start: '2027-12-27', end: '2028-01-10' })
  assert.deepEqual(check('2027-12-26', '2028-01-10', { history }), { error: HOLIDAY_REFUSALS.yearCap(5) })
  assert.equal(heldDaysBetween([row('2027-09-01', '2027-09-14')], '2027-09-05', '2027-09-20'), 10)
  assert.equal(heldDaysBetween([row('2027-09-01', '2027-09-14', new Date())], '2027-09-05', '2027-09-20'), 0)
})

test('a running holiday cannot be moved', () => {
  const current = { holidayStart: '2027-09-18', holidayEnd: '2027-09-25' }
  assert.deepEqual(check('2027-09-21', '2027-10-10', { current }), { error: HOLIDAY_REFUSALS.running })
  // An upcoming one may be replaced.
  assert.deepEqual(check('2027-09-25', '2027-09-26', { current: { holidayStart: '2027-09-22', holidayEnd: '2027-09-23' } }), { start: '2027-09-25', end: '2027-09-26' })
})

test('open orders due on or after the start refuse it, and none never refuses', () => {
  const now = nepal('2027-09-20T10:00')
  assert.equal(holidayStartRefusal('2027-10-06', null, now), null)
  assert.equal(holidayStartRefusal('2027-10-06', nepal('2027-10-05T23:59'), now), null)
  assert.equal(
    holidayStartRefusal('2027-10-06', nepal('2027-10-06T00:00'), now),
    'You have website orders to hand over by Wednesday 6 October. Start your holiday after that, or finish them first.',
  )
  assert.match(holidayStartRefusal('2027-10-06', nepal('2027-10-09T15:00'), now), /by Saturday 9 October\./)
})

test('a holiday that starts before an open order\'s hand-over date is refused', () => {
  const now = nepal('2027-09-20T10:00')
  assert.notEqual(holidayStartRefusal('2027-09-22', nepal('2027-09-23T12:00'), now), null)
  assert.equal(holidayStartRefusal('2027-09-24', nepal('2027-09-23T12:00'), now), null)
})

test('ending a running holiday records today as its last day', () => {
  const f = { holidayStart: '2027-09-11', holidayEnd: '2027-09-30' }
  assert.deepEqual(endHoliday(f, today), { holidayStart: null, holidayEnd: null, history: { endDay: '2027-09-20', cancel: false } })
  // A holiday that already ran out keeps its planned last day.
  assert.deepEqual(endHoliday({ holidayStart: '2027-09-01', holidayEnd: '2027-09-10' }, today).history, { endDay: '2027-09-10', cancel: false })
})

test('ending a holiday on its first day reopens the shop now and counts one held day', () => {
  const f = { holidayStart: '2027-09-20', holidayEnd: '2027-09-29' }
  const ended = endHoliday(f, nepal('2027-09-20T00:05'))
  assert.deepEqual(ended, { holidayStart: null, holidayEnd: null, history: { endDay: '2027-09-20', cancel: false } })
  const history = [row('2027-09-20', ended.history.endDay)]
  assert.equal(heldDays(history, '2027', '2027-09-20'), 1)
  // The cool-down runs from that day: the 27th is refused, the 28th accepted.
  const later = nepal('2027-09-21T10:00')
  assert.match(validateHoliday({ start: '2027-09-27', end: '2027-09-27' }, { now: later, current: {}, history }).error, /Tuesday 28 September/)
  assert.deepEqual(validateHoliday({ start: '2027-09-28', end: '2027-09-28' }, { now: later, current: {}, history }), { start: '2027-09-28', end: '2027-09-28' })
})

test('removing a holiday whose start day has not begun cancels it', () => {
  assert.deepEqual(endHoliday({ holidayStart: '2027-09-21', holidayEnd: '2027-09-25' }, nepal('2027-09-20T23:59')).history, { cancel: true })
  assert.deepEqual(endHoliday({ holidayStart: '2027-09-21', holidayEnd: '2027-09-25' }, nepal('2027-09-21T00:00')).history, { endDay: '2027-09-21', cancel: false })
  assert.deepEqual(endHoliday({}, today).history, { cancel: true })
})

// ── Vendor maintenance limits ────────────────────────────────────────────────

const t0 = nepal('2027-03-10T10:00')
const hours = n => new Date(t0.getTime() + n * H)
const run = (from, to, over = {}) => ({ startedAt: hours(from), endedAt: to === null ? null : hours(to), until: null, setBy: 'VENDOR', endedBy: to === null ? null : 'VENDOR', ...over })

test('switching maintenance off and on does not reset the 72 hours in 7 days', () => {
  const first = validateMaintenanceOn([], t0, { holidayInEffect: false })
  assert.equal(first.until.getTime(), hours(72).getTime())
  // On for 20 hours, off, on again an hour later: 52 hours are left.
  const again = validateMaintenanceOn([run(0, 20)], hours(21), { holidayInEffect: false })
  assert.equal(again.until.getTime(), hours(21 + 52).getTime())
  // Three days of it in the week: nothing is left.
  assert.deepEqual(validateMaintenanceOn([run(0, 40), run(50, 82)], hours(90), { holidayInEffect: false }), { error: MAINTENANCE_REFUSALS.shortFixes })
  // A run older than 7 days no longer counts.
  assert.equal(maintenanceHoursUsed([run(-200, -180)], t0), 0)
  assert.equal(maintenanceHoursLeft([run(-200, -180)], t0), 72)
  // One that straddles the window counts only its part inside.
  assert.equal(maintenanceHoursUsed([run(-170, -160)], t0), 8)
})

test('maintenance cannot be switched on again within 24 hours of running out', () => {
  const expired = run(0, 10, { until: hours(10), endedBy: 'EXPIRED' })
  assert.deepEqual(validateMaintenanceOn([expired], hours(33), { holidayInEffect: false }), { error: MAINTENANCE_REFUSALS.shortFixes })
  assert.equal(validateMaintenanceOn([expired], hours(34), { holidayInEffect: false }).until.getTime(), hours(34 + 62).getTime())
  // An open row whose end has passed is the same thing, not yet closed.
  const lazy = run(0, null, { until: hours(10) })
  assert.deepEqual(validateMaintenanceOn([lazy], hours(20), { holidayInEffect: false }), { error: MAINTENANCE_REFUSALS.shortFixes })
  assert.equal(maintenanceHoursUsed([lazy], hours(20)), 10)
  // Switched off by hand: no wait.
  assert.ok('until' in validateMaintenanceOn([run(0, 10)], hours(11), { holidayInEffect: false }))
})

test('maintenance cannot be switched on during a holiday', () => {
  assert.deepEqual(validateMaintenanceOn([], t0, { holidayInEffect: true }), { error: MAINTENANCE_REFUSALS.onHoliday })
})

test('with 10 hours used this week, maintenance runs for at most 62 hours', () => {
  const r = validateMaintenanceOn([run(-30, -20)], t0, { holidayInEffect: false })
  assert.equal(r.until.getTime(), hours(62).getTime())
  assert.equal(maintenanceHoursLeft([run(-30, -20)], t0), 62)
})

test('an admin hold does not use the vendor\'s hours', () => {
  const hold = run(-100, -10, { setBy: 'ADMIN', endedBy: 'ADMIN' })
  assert.equal(maintenanceHoursUsed([hold], t0), 0)
  assert.equal(validateMaintenanceOn([hold], t0, { holidayInEffect: false }).until.getTime(), hours(72).getTime())
})

// ── The copies ───────────────────────────────────────────────────────────────

test('the exported date helper copies in shop-state, shop-face and shop-modes agree with site-mode for every day of 2027 and 2028', () => {
  const nows = [new Date('2027-06-01T00:00:00Z'), new Date('2028-06-01T00:00:00Z'), new Date('2026-12-31T18:14:59Z'), new Date('2026-12-31T18:15:00Z')]
  for (let day = '2027-01-01'; day <= '2028-12-31'; day = site.addDays(day, 1)) {
    for (const n of [-1, 1, 7, 31]) {
      const want = site.addDays(day, n)
      assert.equal(state._addDays(day, n), want)
      assert.equal(face._addDays(day, n), want)
      assert.equal(modes._addDays(day, n), want)
    }
    for (const now of nows) {
      const want = site.formatNepalDay(day, now)
      assert.equal(state._formatNepalDay(day, now), want)
      assert.equal(face._formatNepalDay(day, now), want)
      assert.equal(modes._formatNepalDay(day, now), want)
      assert.equal(face._formatNepalDate(day, now), site.formatNepalDate(day, now))
    }
    // Every quarter hour of the day falls in the same Nepal day for all of them.
    const midnight = site.nepalInstant(day)
    for (const offset of [0, 1, 6 * H, 18 * H + 14 * 60_000, 24 * H - 1]) {
      const at = new Date(midnight.getTime() + offset)
      assert.equal(site.nepalDayOf(at), day)
      assert.equal(modes._nepalDay(at), day)
      assert.equal(state.nepalDay(at), day)
    }
  }
})

test('the shop-mode facts type is declared the same in shop-state and shop-modes', () => {
  const fields = text => /export interface ShopModeFacts \{([\s\S]*?)\n\}/.exec(text)[1]
    .split('\n').map(l => l.replace(/\/\*\*.*?\*\//g, '').replace(/\/\/.*$/, '').trim()).filter(l => l && !l.startsWith('/') && !l.startsWith('*')).sort()
  assert.deepEqual(fields(read('src/lib/catalog/shop-modes.ts')), fields(read('src/lib/catalog/shop-state.ts')))
})

test('shop-state.ts, shop-face.ts and shop-modes.ts have no import line', () => {
  for (const file of ['src/lib/catalog/shop-state.ts', 'src/lib/catalog/shop-face.ts', 'src/lib/catalog/shop-modes.ts']) {
    assert.doesNotMatch(read(file), /^\s*import\s/m, file)
  }
})

// ── A holiday whose order cutoff has passed is not moved or removed for free ──

const WINDOWS = { acceptHours: 24, handoverDays: 3 }
const D = 86_400_000
/** One seller's shop, driven as the vendor routes drive it (save, change, remove), day by day. */
function shopSim() {
  let history = []
  let current = { holidayStart: null, holidayEnd: null }
  let savedAt = null
  const since = now => (current.holidayStart ? modes.closedSince(modes.orderCutoff(current.holidayStart, WINDOWS, []), savedAt, now) : null)
  const facts = now => ({ ...current, holidayClosedSince: since(now) })
  const closesOn = now => start => { const day = modes._nepalDay(modes.orderCutoff(start, WINDOWS, [])); return day < modes._nepalDay(now) ? modes._nepalDay(now) : day }
  const giveUp = now => {
    const today = modes._nepalDay(now)
    if (!current.holidayStart) return
    const ended = modes.endHoliday(facts(now), now).history
    history = history.map(h => (h.cancelledAt !== null || h.done || h.startDay !== current.holidayStart ? h
      : ended.cancel ? { ...h, cancelledAt: now } : { ...h, startDay: ended.startDay ?? h.startDay, endDay: ended.endDay, done: true }))
    void today
    current = { holidayStart: null, holidayEnd: null }
  }
  return {
    get history() { return history },
    get current() { return current },
    cost: now => modes.givingUpCost(facts(now), now, closesOn(now)),
    save(start, end, now) {
      const r = modes.validateHoliday({ start, end }, { now, current: facts(now), history, closesOn: closesOn(now) })
      if ('error' in r) return r
      giveUp(now)
      history.push({ startDay: r.start, endDay: r.end, cancelledAt: null })
      current = { holidayStart: r.start, holidayEnd: r.end }
      savedAt = now
      return r
    },
    remove(now) { giveUp(now) },
    closed(now) {
      const start = current.holidayStart
      if (!start) return false
      const today = modes._nepalDay(now)
      if (current.holidayEnd < today) return false
      return shopMode({ ...current, holidayCutoff: modes.orderCutoff(start, WINDOWS, []) }, now).mode === 'holiday'
    },
  }
}

test("the reviewer's shield: moving a one-day holiday on every three days is refused", () => {
  const day = d => new Date(Date.parse('2027-03-01T06:00:00Z') + d * D) // a Monday, 11:45 Nepal
  const shop = shopSim()
  let closedDays = 0
  let refusedOn = null
  let refusal = null
  for (let d = 0; d < 60; d++) {
    const now = day(d)
    // Every 3 days the owner presses "Change holiday": a 1-day holiday 4 days ahead.
    if (d % 3 === 0 && refusedOn === null) {
      const start = modes._addDays(modes._nepalDay(now), 4)
      const r = shop.save(start, start, now)
      if ('error' in r) { refusedOn = d; refusal = r.error }
    }
    if (shop.closed(now)) closedDays++
  }
  // The first save closes the shop at once (its cutoff is already behind); the second press is refused.
  assert.equal(refusedOn, 3)
  assert.match(refusal, /^Your shop has already stopped taking orders for this holiday, so changing it ends it today\. A new one can start on /)
  // So the first holiday runs as saved: closed from the save to its one day, and never again in the 60.
  assert.equal(closedDays, 5)
  assert.equal(modes.heldDays(shop.history, '2027', modes._nepalDay(day(59))), 1)
})

test('removing a holiday after its cutoff and saving another counts the closed days and keeps the cool-down', () => {
  const day = d => new Date(Date.parse('2027-03-01T06:00:00Z') + d * D)
  const dayName = d => modes._nepalDay(day(d))
  const shop = shopSim()
  assert.deepEqual(shop.save(dayName(4), dayName(4), day(0)), { start: dayName(4), end: dayName(4) })
  // Day 3: the shop has been closed since the save. The card says what giving it up costs.
  // The next one named is the first a save would really accept: its cutoff must fall after the 7 days.
  const cost = shop.cost(day(3))
  assert.deepEqual({ days: cost.days, from: cost.from }, { days: 4, from: dayName(0) })
  assert.ok(cost.nextFrom > dayName(11))
  assert.equal(modes.givingUpCost({ holidayStart: dayName(4), holidayEnd: dayName(4), holidayClosedSince: day(0) }, day(3)).nextFrom, dayName(11))
  shop.remove(day(3))
  assert.ok('error' in shop.save(modes._addDays(cost.nextFrom, -1), modes._addDays(cost.nextFrom, -1), day(3)))
  const probe = modes.validateHoliday({ start: cost.nextFrom, end: cost.nextFrom }, { now: day(3), current: {}, history: shop.history, closesOn: s => modes._nepalDay(modes.orderCutoff(s, WINDOWS, [])) })
  assert.deepEqual(probe, { start: cost.nextFrom, end: cost.nextFrom })
  // The four closed days are held days, for the year and for the cool-down.
  assert.equal(modes.heldDays(shop.history, '2027', dayName(3)), 4)
  assert.equal(shop.history.filter(h => h.cancelledAt !== null).length, 0)
  // A new holiday may not close the shop inside the 7 days after: its cutoff counts, not only its first day.
  for (const ahead of [4, 8, 11]) {
    const r = shop.save(dayName(3 + ahead), dayName(3 + ahead), day(3))
    assert.ok('error' in r, `start ${ahead} days ahead`)
    assert.match(r.error, /^Your next holiday can start on .* at the earliest: 7 days after your last one ended\.$/)
  }
  // The same loop for 60 days stays within the normal limits.
  const loop = shopSim()
  let closed = 0
  for (let d = 0; d < 60; d++) {
    const now = day(d)
    if (d % 3 === 0) { loop.remove(now); loop.save(dayName(d + 4), dayName(d + 4), now) }
    if (loop.closed(now)) closed++
  }
  // Every day the shop was closed is a held day (the day a holiday is given up counts too), and
  // between two closures it is open for the whole cool-down.
  const held = loop.history.filter(h => h.cancelledAt === null)
  assert.equal(closed, 15)
  assert.equal(modes.heldDays(loop.history, '2027', dayName(59)), 20)
  for (let i = 1; i < held.length; i++) assert.ok(held[i].startDay > modes._addDays(held[i - 1].endDay, 7), `${held[i - 1].endDay} then ${held[i].startDay}`)
})

test('changing or removing a holiday before its cutoff still costs nothing', () => {
  const day = d => new Date(Date.parse('2027-03-01T06:00:00Z') + d * D)
  const dayName = d => modes._nepalDay(day(d))
  const shop = shopSim()
  // Twenty days ahead: the cutoff is far off.
  assert.ok(!('error' in shop.save(dayName(20), dayName(22), day(0))))
  assert.equal(shop.closed(day(1)), false)
  assert.equal(shop.cost(day(1)), null)
  assert.ok(!('error' in shop.save(dayName(25), dayName(26), day(1))))
  shop.remove(day(2))
  assert.equal(shop.history.length, 2)
  assert.ok(shop.history.every(h => h.cancelledAt !== null))
  assert.equal(modes.heldDays(shop.history, '2027', dayName(40)), 0)
  // And a new one is free of any cool-down.
  assert.ok(!('error' in shop.save(dayName(6), dayName(6), day(2))))
  // A shop with no cutoff (not selling on the website) is never closed early, so it is always free.
  assert.equal(modes.closedSince(null, day(0), day(3)), null)
  assert.deepEqual(modes.endHoliday({ holidayStart: dayName(4), holidayEnd: dayName(4), holidayClosedSince: null }, day(3)).history, { cancel: true })
})

test('closedSince is the cutoff, or the save when the holiday was saved after it', () => {
  const cutoff = new Date('2027-03-02T00:00:00Z')
  assert.equal(modes.closedSince(cutoff, new Date('2027-03-01T00:00:00Z'), new Date('2027-03-01T12:00:00Z')), null)
  assert.equal(modes.closedSince(cutoff, new Date('2027-03-01T00:00:00Z'), new Date('2027-03-03T00:00:00Z')).getTime(), cutoff.getTime())
  assert.equal(modes.closedSince(cutoff, new Date('2027-03-02T09:00:00Z'), new Date('2027-03-03T00:00:00Z')).toISOString(), '2027-03-02T09:00:00.000Z')
  assert.equal(modes.closedSince(cutoff, null, new Date('2027-03-03T00:00:00Z')).getTime(), cutoff.getTime())
})
