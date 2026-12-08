import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  parseMaintenance, ordersBlocked, MAINTENANCE_DEFAULTS,
  MAINTENANCE_FALLBACK_TITLE as SHARED_TITLE,
  MAINTENANCE_FALLBACK_MESSAGE as SHARED_MESSAGE,
  ORDERS_PAUSED_FALLBACK_MESSAGE as SHARED_PAUSED,
} from './site-settings-shared.ts'
import {
  SITE_HOLIDAY_MAX_DAYS, NOTICE_DAYS_MAX,
  MAINTENANCE_FALLBACK_TITLE, MAINTENANCE_FALLBACK_MESSAGE, ORDERS_PAUSED_FALLBACK_MESSAGE,
  nepalInstant, normalizeNepalTime, nepalDayOf, addDays, formatNepalDay, formatNepalDate, formatNepalTime,
  effectiveSiteMode, siteModeSummary, siteBoundaries, latestBoundary, validateMaintenance, clearMaintenance,
  workingHolidays, legacyMaintenance, ordersRefusal, saturdayAfter, maintenanceNext, holidayNext, statusText,
  HOLIDAY_STRIP_PAUSED, HOLIDAY_STRIP_ACCEPTED, HOLIDAY_STRIP_ANNOUNCE, HOLIDAY_CHECKOUT_AGAIN, HOLIDAY_SATURDAY_WARNING,
} from './site-mode.ts'
import { addWorkingDays, addWorkingHours } from '../../scripts/vendor/working-time.mjs'

const SITE_MODE_PATH = fileURLToPath(new URL('./site-mode.ts', import.meta.url))

const base = (over = {}) => ({ ...MAINTENANCE_DEFAULTS, ...over })
const dashain = (over = {}) => ({
  startsOn: '2027-10-06', endsOn: '2027-10-16', orders: 'paused', title: 'Dashain', message: '', noticeDays: 3, ...over,
})

// What store-config's maintenance object was at ccad407, written out once here.
function todaysLegacy(m) {
  return {
    closed:       m.closed,
    ordersPaused: ordersBlocked(m),
    title:        m.title || SHARED_TITLE,
    message:      m.message || (m.closed ? SHARED_MESSAGE : SHARED_PAUSED),
    backBy:       m.backBy || null,
  }
}

test('every old five-key value gives today\'s answer', () => {
  const now = new Date('2027-10-01T00:00:00Z')
  const shapes = [
    { title: '', message: '', backBy: '' },
    { title: '', message: 'Back at noon', backBy: '' },
    { title: '  ', message: '  ', backBy: '' },
    { title: 'Stocktake', message: 'Back at noon', backBy: '2027-10-06T22:00:00' },
  ]
  for (const words of shapes) for (const closed of [false, true]) for (const ordersPaused of [false, true]) {
    const m = parseMaintenance(JSON.stringify({ closed, ordersPaused, ...words }))
    const s = effectiveSiteMode(m, now)
    assert.equal(s.ordersBlocked, ordersBlocked(m))
    assert.equal(s.kind, closed ? 'closed' : ordersPaused ? 'paused' : 'open')
    assert.equal(s.strip === null, !(ordersPaused && !closed))
    if (s.strip !== null) assert.equal(s.strip, m.message.trim() || ORDERS_PAUSED_FALLBACK_MESSAGE)
    if (s.ordersBlocked) assert.equal(ordersRefusal(m, s, now), m.message.trim() || ORDERS_PAUSED_FALLBACK_MESSAGE)
    assert.equal(JSON.stringify(legacyMaintenance(m, now)), JSON.stringify(todaysLegacy(m)))
    assert.equal(s.dispatchFrom, null)
    assert.equal(s.nextChangeAt, null)
    if (words.backBy) assert.equal(s.backByLabel, 'Wednesday 6 October, 10:00 pm')
    else assert.equal(s.backByLabel, null)
  }
  const m = parseMaintenance(JSON.stringify({ closed: false, ordersPaused: true, title: '', message: 'Back at noon', backBy: '' }))
  assert.equal(effectiveSiteMode(m, now).strip, 'Back at noon')
})

test('an absent setting is the old default and opens the store', () => {
  const m = parseMaintenance(null)
  const s = effectiveSiteMode(m, new Date('2027-10-01T00:00:00Z'))
  assert.equal(s.kind, 'open')
  assert.equal(s.ordersBlocked, false)
  assert.equal(s.strip, null)
})

test('the fallback texts copied into site-mode equal site-settings-shared', () => {
  assert.equal(MAINTENANCE_FALLBACK_TITLE, SHARED_TITLE)
  assert.equal(MAINTENANCE_FALLBACK_MESSAGE, SHARED_MESSAGE)
  assert.equal(ORDERS_PAUSED_FALLBACK_MESSAGE, SHARED_PAUSED)
})

test('during a paused holiday the legacy maintenance message is the holiday message, not a stale maintenance message', () => {
  const now = new Date('2027-10-08T06:00:00Z')
  const m = base({ message: 'Back at noon', backBy: '2027-10-06T22:00', holiday: dashain({ message: 'Happy Dashain from all of us.' }) })
  const legacy = legacyMaintenance(m, now)
  assert.deepEqual(legacy, { closed: false, ordersPaused: true, title: 'Dashain', message: 'Happy Dashain from all of us.', backBy: null })
  assert.deepEqual(Object.keys(legacy), ['closed', 'ordersPaused', 'title', 'message', 'backBy'])
  const plain = legacyMaintenance(base({ message: 'Back at noon', holiday: dashain() }), now)
  assert.equal(plain.message, HOLIDAY_STRIP_PAUSED('Dashain', 'Wednesday 6 October', 'Saturday 16 October'))
})

test('a closing with endsAt gives the legacy backBy from endsAt in +05:45', () => {
  const now = new Date('2027-10-06T06:00:00Z')
  const m = base({ closed: true, endsAt: '2027-10-06T22:00', backBy: '2027-10-07T09:00' })
  const legacy = legacyMaintenance(m, now)
  assert.equal(legacy.backBy, '2027-10-06T22:00:00+05:45')
  assert.equal(new Date(legacy.backBy).toISOString(), '2027-10-06T16:15:00.000Z')
  assert.equal(legacy.closed, true)
  assert.equal(legacy.ordersPaused, true)
  assert.equal(legacy.title, SHARED_TITLE)
  assert.equal(legacy.message, SHARED_MESSAGE)
})

test('a closing scheduled for next week gives the legacy object closed false and ordersPaused false', () => {
  const now = new Date('2027-10-01T06:00:00Z')
  const m = base({ closed: true, startsAt: '2027-10-08T22:00' })
  const legacy = legacyMaintenance(m, now)
  assert.equal(legacy.closed, false)
  assert.equal(legacy.ordersPaused, false)
  assert.equal(effectiveSiteMode(m, now).kind, 'open')
})

test('a time with seconds is accepted and saved without them', () => {
  const now = new Date('2027-10-01T06:00:00Z')
  const r = validateMaintenance({ closed: true, ordersPaused: false, title: '', message: '', backBy: '2027-10-06T22:00:00', startsAt: '2027-10-05T08:30:15.250', endsAt: '2027-10-06T22:00:00' }, now, MAINTENANCE_DEFAULTS)
  assert.ok('value' in r, r.error)
  assert.equal(r.value.backBy, '2027-10-06T22:00')
  assert.equal(r.value.startsAt, '2027-10-05T08:30')
  assert.equal(r.value.endsAt, '2027-10-06T22:00')
  assert.equal(normalizeNepalTime('2027-10-06'), '2027-10-06T00:00')
  assert.equal(normalizeNepalTime(''), '')
})

test('the Saturday warning shows when the day after the holiday is a Saturday', () => {
  assert.equal(saturdayAfter(base({ holiday: dashain({ endsOn: '2027-10-15' }) })), true)
  assert.equal(saturdayAfter(base({ holiday: dashain() })), false)
  assert.equal(saturdayAfter(base()), false)
  assert.equal(HOLIDAY_SATURDAY_WARNING, 'Sellers do not send parcels on Saturdays. Seller items are sent from the next working day.')
})

test('a Nepal time string is 5:45 ahead of UTC whatever the host zone', () => {
  assert.equal(nepalInstant('2027-10-06T22:00').toISOString(), '2027-10-06T16:15:00.000Z')
  assert.equal(nepalInstant('2027-10-06').toISOString(), '2027-10-05T18:15:00.000Z')
  assert.equal(nepalInstant('2027-10-06T22:00:59.999').toISOString(), '2027-10-06T16:15:00.000Z')
  for (const bad of ['', '2027-02-30', '2027-13-01', '2027-10-06T24:00', '2027-10-06 22:00', '6 October', '2027-10-06T22:60']) {
    assert.equal(nepalInstant(bad), null, bad)
  }
  const script = `
    if (new Date(2027, 0, 1).getTimezoneOffset() !== 300) { console.log('zone not applied'); process.exit(2) }
    const m = await import(${JSON.stringify('file:///' + SITE_MODE_PATH.replace(/\\/g, '/'))})
    const at = m.nepalInstant('2027-10-06T22:00')
    console.log(at.toISOString() + '|' + m.formatNepalTime(at, at) + '|' + m.nepalDayOf(new Date('2027-10-16T18:15:00Z')))
  `
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ: 'America/New_York' }, encoding: 'utf8' }).trim()
  assert.equal(out, '2027-10-06T16:15:00.000Z|Wednesday 6 October, 10:00 pm|2027-10-17')
})

test('the twelve-hour clock writes midnight and noon as 12', () => {
  const now = new Date('2027-10-01T00:00:00Z')
  assert.equal(formatNepalTime(nepalInstant('2027-10-06T00:05'), now), 'Wednesday 6 October, 12:05 am')
  assert.equal(formatNepalTime(nepalInstant('2027-10-06T12:00'), now), 'Wednesday 6 October, 12:00 pm')
  assert.equal(formatNepalTime(nepalInstant('2027-10-06T09:07'), now), 'Wednesday 6 October, 9:07 am')
})

test('a holiday ending on the 16th is in effect until Nepal midnight starting the 17th', () => {
  const m = base({ holiday: dashain() })
  assert.equal(effectiveSiteMode(m, new Date('2027-10-16T18:14:59Z')).kind, 'holiday')
  assert.equal(effectiveSiteMode(m, new Date('2027-10-16T18:15:00Z')).kind, 'open')
  assert.equal(effectiveSiteMode(m, new Date('2027-10-05T18:14:59Z')).kind, 'open')
  assert.equal(effectiveSiteMode(m, new Date('2027-10-05T18:15:00Z')).kind, 'holiday')
})

test('a holiday that takes orders does not block them and gives dispatchFrom the next day', () => {
  const now = new Date('2027-10-08T06:00:00Z')
  const s = effectiveSiteMode(base({ holiday: dashain({ orders: 'accepted' }) }), now)
  assert.equal(s.kind, 'holiday')
  assert.equal(s.ordersBlocked, false)
  assert.equal(s.dispatchFrom, '2027-10-17')
  assert.equal(s.strip, 'Dashain: orders placed now are sent from Sunday 17 October.')
  assert.equal(s.strip, HOLIDAY_STRIP_ACCEPTED('Dashain', 'Sunday 17 October'))
  assert.deepEqual(legacyMaintenance(base({ holiday: dashain({ orders: 'accepted' }) }), now).ordersPaused, false)
})

test('a paused holiday blocks orders and says when ordering returns', () => {
  const now = new Date('2027-10-08T06:00:00Z')
  const m = base({ holiday: dashain({ message: '  Happy Dashain.  ' }) })
  const s = effectiveSiteMode(m, now)
  assert.equal(s.ordersBlocked, true)
  assert.equal(s.dispatchFrom, null)
  assert.equal(s.title, 'Dashain')
  assert.equal(s.message, 'Happy Dashain.')
  assert.equal(s.strip, 'Dashain: we are closed from Wednesday 6 October to Saturday 16 October and are not taking orders. You can still browse and save items.')
  assert.equal(HOLIDAY_CHECKOUT_AGAIN('Sunday 17 October'), 'We take orders again on Sunday 17 October.')
  assert.equal(ordersRefusal(m, s, now), 'Happy Dashain. We take orders again on Sunday 17 October.')
  const plain = base({ message: 'Back at noon', holiday: dashain() })
  assert.equal(ordersRefusal(plain, effectiveSiteMode(plain, now), now), `${ORDERS_PAUSED_FALLBACK_MESSAGE} We take orders again on Sunday 17 October.`)
})

test('a holiday is announced noticeDays before and not earlier', () => {
  const m = base({ holiday: dashain() })
  const before = effectiveSiteMode(m, new Date('2027-10-02T18:14:59Z'))
  assert.equal(before.strip, null)
  const announced = effectiveSiteMode(m, new Date('2027-10-02T18:15:00Z'))
  assert.equal(announced.kind, 'open')
  assert.equal(announced.ordersBlocked, false)
  assert.equal(announced.strip, 'Dashain: we are closed from Wednesday 6 October to Saturday 16 October. Orders placed before then are sent as usual.')
  assert.equal(announced.strip, HOLIDAY_STRIP_ANNOUNCE('Dashain', 'Wednesday 6 October', 'Saturday 16 October', true))
  const taking = effectiveSiteMode(base({ holiday: dashain({ orders: 'accepted' }) }), new Date('2027-10-04T00:00:00Z'))
  assert.equal(taking.strip, 'Dashain: we are closed from Wednesday 6 October to Saturday 16 October.')
  const none = effectiveSiteMode(base({ holiday: dashain({ noticeDays: 0 }) }), new Date('2027-10-05T18:14:59Z'))
  assert.equal(none.strip, null)
})

test('closed in its window wins over a holiday', () => {
  const now = new Date('2027-10-08T06:00:00Z')
  const s = effectiveSiteMode(base({ closed: true, holiday: dashain({ orders: 'accepted' }) }), now)
  assert.equal(s.kind, 'closed')
  assert.equal(s.ordersBlocked, true)
  assert.equal(s.strip, null)
  assert.equal(s.dispatchFrom, null)
  const p = effectiveSiteMode(base({ ordersPaused: true, holiday: dashain() }), now)
  assert.equal(p.kind, 'paused')
})

test('a scheduled closing is open before startsAt and closed after', () => {
  const m = base({ closed: true, startsAt: '2027-10-06T22:00', endsAt: '2027-10-07T06:00' })
  assert.equal(effectiveSiteMode(m, new Date('2027-10-06T16:14:59Z')).kind, 'open')
  assert.equal(effectiveSiteMode(m, new Date('2027-10-06T16:15:00Z')).kind, 'closed')
  assert.equal(effectiveSiteMode(m, new Date('2027-10-07T00:14:59Z')).kind, 'closed')
  assert.equal(effectiveSiteMode(m, new Date('2027-10-07T00:15:00Z')).kind, 'open')
  const paused = base({ ordersPaused: true, startsAt: '2027-10-06T22:00' })
  assert.equal(effectiveSiteMode(paused, new Date('2027-10-06T16:14:59Z')).ordersBlocked, false)
  assert.equal(effectiveSiteMode(paused, new Date('2027-10-06T16:15:00Z')).kind, 'paused')
})

test('endsAt in the past means open, and backByLabel comes from endsAt', () => {
  const m = base({ closed: true, endsAt: '2027-10-06T22:00', backBy: '2027-10-09T10:00' })
  const s = effectiveSiteMode(m, new Date('2027-10-07T00:00:00Z'))
  assert.equal(s.kind, 'open')
  assert.equal(s.ordersBlocked, false)
  assert.equal(s.backByLabel, 'Wednesday 6 October, 10:00 pm')
  assert.equal(effectiveSiteMode(base({ closed: true, backBy: '2027-10-09T10:00' }), new Date('2027-10-07T00:00:00Z')).backByLabel, 'Saturday 9 October, 10:00 am')
})

test('nextChangeAt is the next boundary after now', () => {
  const m = base({ closed: true, startsAt: '2027-10-01T22:00', endsAt: '2027-10-02T06:00', holiday: dashain() })
  assert.deepEqual(siteBoundaries(m).map(d => d.toISOString()), [
    '2027-10-01T16:15:00.000Z', '2027-10-02T00:15:00.000Z',
    '2027-10-02T18:15:00.000Z', '2027-10-05T18:15:00.000Z', '2027-10-16T18:15:00.000Z',
  ])
  assert.equal(effectiveSiteMode(m, new Date('2027-10-01T00:00:00Z')).nextChangeAt.toISOString(), '2027-10-01T16:15:00.000Z')
  assert.equal(effectiveSiteMode(m, new Date('2027-10-01T16:15:00Z')).nextChangeAt.toISOString(), '2027-10-02T00:15:00.000Z')
  assert.equal(effectiveSiteMode(m, new Date('2027-10-10T00:00:00Z')).nextChangeAt.toISOString(), '2027-10-16T18:15:00.000Z')
  assert.equal(effectiveSiteMode(m, new Date('2027-10-20T00:00:00Z')).nextChangeAt, null)
  // a schedule counts only while a switch is on
  assert.deepEqual(siteBoundaries(base({ startsAt: '2027-10-01T22:00', endsAt: '2027-10-02T06:00' })), [])
  assert.equal(latestBoundary(siteBoundaries(m), new Date('2027-10-03T00:00:00Z')).toISOString(), '2027-10-02T18:15:00.000Z')
  assert.equal(latestBoundary(siteBoundaries(m), new Date('2027-09-01T00:00:00Z')), null)
})

test('a date in another year carries the year', () => {
  const now = new Date('2027-10-01T00:00:00Z')
  assert.equal(formatNepalDay('2028-01-02', now), 'Sunday 2 January 2028')
  assert.equal(formatNepalDay('2027-10-06', now), 'Wednesday 6 October')
  assert.equal(formatNepalDate('2027-10-06', now), '6 October')
  assert.equal(formatNepalDate('2028-01-02', now), '2 January 2028')
  // the year is Nepal's: 18:15 UTC on 31 December is already 2028 in Kathmandu
  assert.equal(formatNepalDay('2028-01-02', new Date('2027-12-31T18:15:00Z')), 'Sunday 2 January')
  assert.equal(nepalDayOf(new Date('2027-12-31T18:15:00Z')), '2028-01-01')
  assert.equal(addDays('2027-12-31', 1), '2028-01-01')
  assert.equal(addDays('2028-03-01', -1), '2028-02-29')
})

test('parseMaintenance keeps every new key and a round trip loses nothing', () => {
  const full = { closed: true, ordersPaused: false, title: 'T', message: 'M', backBy: '2027-10-06T22:00', startsAt: '2027-10-05T08:00', endsAt: '2027-10-06T22:00', holiday: dashain({ orders: 'accepted', message: 'Hi', noticeDays: 5 }) }
  const once = parseMaintenance(JSON.stringify(full))
  assert.deepEqual(once, full)
  assert.deepEqual(parseMaintenance(JSON.stringify(once)), full)
  // the bot's spread keeps the holiday
  assert.deepEqual(parseMaintenance(JSON.stringify({ ...once, closed: false })).holiday, full.holiday)
  const old = parseMaintenance(JSON.stringify({ closed: false, ordersPaused: true, title: '', message: '', backBy: '' }))
  assert.deepEqual(old, { closed: false, ordersPaused: true, title: '', message: '', backBy: '', startsAt: '', endsAt: '', holiday: null })
  assert.equal(parseMaintenance(JSON.stringify({ holiday: dashain({ noticeDays: 99 }) })).holiday.noticeDays, NOTICE_DAYS_MAX)
  assert.equal(parseMaintenance(JSON.stringify({ holiday: dashain({ noticeDays: -2 }) })).holiday.noticeDays, 0)
  assert.equal(parseMaintenance(JSON.stringify({ holiday: { startsOn: '2027-10-06', endsOn: '2027-10-16' } })).holiday.noticeDays, 3)
})

test('a malformed holiday is dropped by the parser, not thrown', () => {
  for (const holiday of [{ startsOn: '6 Oct', endsOn: '2027-10-16' }, { startsOn: '2027-10-06' }, 'Dashain', 7, [], { startsOn: '2027-02-30', endsOn: '2027-03-02' }]) {
    const m = parseMaintenance(JSON.stringify({ closed: false, holiday }))
    assert.equal(m.holiday, null, JSON.stringify(holiday))
  }
  assert.deepEqual(parseMaintenance('not json'), MAINTENANCE_DEFAULTS)
  assert.deepEqual(parseMaintenance('null'), MAINTENANCE_DEFAULTS)
})

test('validateMaintenance refuses an end before the start, a 31-day holiday, a newly entered past holiday, a 401-character message and an unknown key', () => {
  const now = new Date('2027-10-01T06:00:00Z')
  const ok = { closed: false, ordersPaused: false, title: '', message: '', backBy: '' }
  assert.ok('value' in validateMaintenance(ok, now, MAINTENANCE_DEFAULTS), 'an old five-key value is accepted')
  assert.deepEqual(validateMaintenance(ok, now, MAINTENANCE_DEFAULTS).value, parseMaintenance(JSON.stringify(ok)))
  const refused = [
    { ...ok, startsAt: '2027-10-06T22:00', endsAt: '2027-10-06T21:00' },
    { ...ok, startsAt: '2027-10-06T22:00', endsAt: '2027-10-06T22:00' },
    { ...ok, holiday: dashain({ startsOn: '2027-10-06', endsOn: '2027-11-05' }) },
    { ...ok, holiday: dashain({ startsOn: '2027-09-10', endsOn: '2027-09-20' }) },
    { ...ok, message: 'x'.repeat(401) },
    { ...ok, title: 'x'.repeat(81) },
    { ...ok, colour: 'red' },
    { ...ok, holiday: { ...dashain(), colour: 'red' } },
    { ...ok, holiday: dashain({ endsOn: '2027-10-05' }) },
    { ...ok, holiday: dashain({ title: 'x'.repeat(41) }) },
    { ...ok, holiday: dashain({ title: '   ' }) },
    { ...ok, holiday: dashain({ message: 'x'.repeat(301) }) },
    { ...ok, holiday: dashain({ orders: 'maybe' }) },
    { ...ok, holiday: dashain({ noticeDays: 15 }) },
    { ...ok, holiday: dashain({ noticeDays: 1.5 }) },
    { ...ok, backBy: 'tomorrow' },
    { ...ok, closed: 'yes' },
    'closed',
    null,
    [ok],
  ]
  for (const raw of refused) {
    const r = validateMaintenance(raw, now, MAINTENANCE_DEFAULTS)
    assert.ok('error' in r && typeof r.error === 'string' && r.error.length > 0, JSON.stringify(raw))
  }
  const exact = validateMaintenance({ ...ok, message: 'x'.repeat(400), holiday: dashain({ startsOn: '2027-10-06', endsOn: '2027-11-04', message: 'x'.repeat(300) }) }, now, MAINTENANCE_DEFAULTS)
  assert.ok('value' in exact, exact.error)
  assert.equal(SITE_HOLIDAY_MAX_DAYS, 30)
  const noNotice = validateMaintenance({ ...ok, holiday: { startsOn: '2027-10-06', endsOn: '2027-10-16', orders: 'paused', title: ' Dashain ', message: '' } }, now, MAINTENANCE_DEFAULTS)
  assert.equal(noNotice.value.holiday.noticeDays, 3)
  assert.equal(noNotice.value.holiday.title, 'Dashain')
})

test('a stored holiday that has ended is dropped on save, not refused', () => {
  const now = new Date('2027-10-20T06:00:00Z')
  const stored = base({ holiday: dashain() })
  const r = validateMaintenance({ closed: true, ordersPaused: false, title: '', message: '', backBy: '', startsAt: '', endsAt: '', holiday: dashain() }, now, stored)
  assert.ok('value' in r, r.error)
  assert.equal(r.value.closed, true)
  assert.equal(r.value.holiday, null)
  // a holiday still running is kept
  const running = validateMaintenance({ closed: false, ordersPaused: false, title: '', message: '', backBy: '', holiday: dashain() }, new Date('2027-10-10T06:00:00Z'), stored)
  assert.deepEqual(running.value.holiday, dashain())
})

test('clearMaintenance switches off the schedule and the holiday and keeps the words', () => {
  const m = base({ closed: true, ordersPaused: true, title: 'T', message: 'M', backBy: '2027-10-06T22:00', startsAt: '2027-10-05T08:00', endsAt: '2027-10-06T22:00', holiday: dashain() })
  assert.deepEqual(clearMaintenance(m), { closed: false, ordersPaused: false, title: 'T', message: 'M', backBy: '2027-10-06T22:00', startsAt: '', endsAt: '', holiday: null })
  assert.deepEqual(maintenanceNext(m, 'off'), clearMaintenance(m))
  assert.deepEqual(maintenanceNext(m, 'on'), { ...m, closed: true, ordersPaused: false, startsAt: '', endsAt: '' })
  assert.deepEqual(maintenanceNext(m, 'pause'), { ...m, closed: false, ordersPaused: true, startsAt: '', endsAt: '' })
  assert.deepEqual(holidayNext(m, 'off'), { ...m, holiday: null })
})

test('workingHolidays adds every day of the site holiday once', () => {
  const m = base({ holiday: dashain({ startsOn: '2027-10-14', endsOn: '2027-10-17' }) })
  assert.deepEqual(workingHolidays(['2027-10-15', '2027-08-01', '2027-08-01'], m), ['2027-08-01', '2027-10-14', '2027-10-15', '2027-10-16', '2027-10-17'])
  assert.deepEqual(workingHolidays(['2027-08-01'], base()), ['2027-08-01'])
  // a holiday that takes orders is still the platform's festival break
  assert.deepEqual(workingHolidays([], base({ holiday: dashain({ startsOn: '2027-10-14', endsOn: '2027-10-14', orders: 'accepted' }) })), ['2027-10-14'])
})

test('a day of the site holiday is skipped like a listed holiday', () => {
  // Wednesday 13 October 2027, 10:00 Nepal; the site holiday is Thursday 14 October only.
  const from = nepalInstant('2027-10-13T10:00')
  const m = base({ holiday: dashain({ startsOn: '2027-10-14', endsOn: '2027-10-14' }) })
  assert.equal(addWorkingDays(from, 1, workingHolidays([], m)).getTime(), addWorkingDays(from, 1, ['2027-10-14']).getTime())
  assert.equal(addWorkingDays(from, 1, workingHolidays([], m)).toISOString(), nepalInstant('2027-10-15T10:00').toISOString())
  assert.equal(addWorkingHours(from, 24, workingHolidays([], base())).toISOString(), nepalInstant('2027-10-14T10:00').toISOString())
})

test('seller deadlines read the working holidays, not the listed holidays alone', () => {
  const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const read = p => strip(readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8'))
  const settings = read('./vendor-orders/settings.ts')
  assert.match(settings, /workingHolidays\(/)
  for (const p of ['./vendor-orders/place.ts', './vendor-orders/actions.ts']) {
    const src = read(p)
    assert.doesNotMatch(src, /texts\.holidays/, p)
    assert.match(src, /getWorkingHolidays\(\)/, p)
  }
})

test('siteModeSummary names what is in effect and what is scheduled', () => {
  const now = new Date('2027-10-01T00:00:00Z')
  assert.deepEqual(siteModeSummary(base({ holiday: dashain() }), now), ['Store open', 'Dashain holiday from Wednesday 6 October to Saturday 16 October (orders paused)'])
  assert.deepEqual(siteModeSummary(base(), now), ['Store open'])
  assert.deepEqual(siteModeSummary(base({ closed: true, startsAt: '2027-10-06T22:00', endsAt: '2027-10-07T06:00' }), now),
    ['Store open', 'Store closes at Wednesday 6 October, 10:00 pm', 'Store reopens at Thursday 7 October, 6:00 am'])
  assert.deepEqual(siteModeSummary(base({ closed: true }), now), ['Store closed for maintenance'])
  assert.deepEqual(siteModeSummary(base({ ordersPaused: true, endsAt: '2027-10-01T22:00' }), now), ['Ordering paused', 'Ordering resumes at Friday 1 October, 10:00 pm'])
  assert.deepEqual(siteModeSummary(base({ holiday: dashain({ orders: 'accepted' }) }), new Date('2027-10-08T00:00:00Z')),
    ['Dashain holiday until Saturday 16 October (orders taken, sent from Sunday 17 October)'])
  assert.equal(statusText(base({ holiday: dashain() }), now), 'Store open\nDashain holiday from Wednesday 6 October to Saturday 16 October (orders paused)')
})

test('site-mode.ts has no value import line', () => {
  const src = readFileSync(SITE_MODE_PATH, 'utf8')
  for (const line of src.split(/\r?\n/)) {
    if (/^\s*import\b/.test(line)) assert.match(line, /^\s*import type\s/, line)
    assert.doesNotMatch(line, /\brequire\(|\bimport\(/, line)
  }
  assert.doesNotMatch(src, /toLocale|Intl\./)
})

// ── The gates' helpers (checkout block, dispatch sentence, store-config's mode) ──
import { checkoutBlock, dispatchNoteAt, storeConfigMode, CART_SAVED_NOTE } from './site-mode.ts'

test('the checkout block of a five-key value is today\'s words, also while closed', () => {
  const now = new Date('2027-10-01T00:00:00Z')
  for (const closed of [false, true]) {
    for (const message of ['', '  ', 'Back at noon']) {
      const m = base({ closed, ordersPaused: !closed, message })
      const b = checkoutBlock(m, effectiveSiteMode(m, now), now)
      assert.deepEqual(b, { title: 'Ordering is paused', message: message.trim() || SHARED_PAUSED, note: CART_SAVED_NOTE })
    }
  }
})

test('the checkout block of a paused holiday says when orders are taken again and that the cart is saved', () => {
  const m = base({ message: 'Back at noon', holiday: dashain() })
  const now = new Date('2027-10-10T06:00:00Z')
  const b = checkoutBlock(m, effectiveSiteMode(m, now), now)
  assert.equal(b.title, 'Ordering is paused')
  assert.equal(b.message, HOLIDAY_STRIP_PAUSED('Dashain', 'Wednesday 6 October', 'Saturday 16 October'))
  assert.equal(b.note, 'We take orders again on Sunday 17 October. Your cart is saved.')
  const own = base({ holiday: dashain({ message: 'Happy Dashain to all.' }) })
  assert.equal(checkoutBlock(own, effectiveSiteMode(own, now), now).message, 'Happy Dashain to all.')
})

test('the dispatch sentence exists only for an order placed during a holiday that takes orders', () => {
  const m = base({ holiday: dashain({ orders: 'accepted' }) })
  assert.equal(dispatchNoteAt(m, new Date('2027-10-05T18:14:59Z')), null)                 // the evening before
  assert.equal(dispatchNoteAt(m, new Date('2027-10-10T06:00:00Z')), HOLIDAY_STRIP_ACCEPTED('Dashain', 'Sunday 17 October'))
  assert.equal(dispatchNoteAt(m, new Date('2027-10-16T18:15:00Z')), null)                 // Nepal midnight starting the 17th
  assert.equal(dispatchNoteAt(base({ holiday: dashain() }), new Date('2027-10-10T06:00:00Z')), null)   // paused: no order at all
  assert.equal(dispatchNoteAt(base({ closed: true, holiday: dashain({ orders: 'accepted' }) }), new Date('2027-10-10T06:00:00Z')), null)
})

test('store-config\'s mode is open with nothing set, and carries no holiday once it has ended', () => {
  const now = new Date('2027-10-20T00:00:00Z')
  const open = { kind: 'open', ordersBlocked: false, title: '', message: '', backBy: null, holiday: null, strip: null, nextChangeAt: null }
  assert.deepEqual(storeConfigMode(base(), now), open)
  assert.deepEqual(storeConfigMode(base({ backBy: '2027-10-06T22:00', holiday: dashain() }), now), open)
})

test('store-config\'s mode gives times in +05:45 and the holiday with its dispatch day', () => {
  const closing = base({ closed: true, backBy: '2027-10-06T22:00:30', endsAt: '2027-10-07T08:00' })
  const c = storeConfigMode(closing, new Date('2027-10-06T00:00:00Z'))
  assert.equal(c.kind, 'closed')
  assert.equal(c.ordersBlocked, true)
  assert.equal(c.backBy, '2027-10-07T08:00:00+05:45')
  assert.equal(c.nextChangeAt, '2027-10-07T02:15:00.000Z')
  assert.equal(storeConfigMode(base({ ordersPaused: true, backBy: '2027-10-06T22:00:30' }), new Date('2027-10-06T00:00:00Z')).backBy, '2027-10-06T22:00:00+05:45')

  const taking = storeConfigMode(base({ holiday: dashain({ orders: 'accepted' }) }), new Date('2027-10-10T06:00:00Z'))
  assert.equal(taking.kind, 'holiday')
  assert.equal(taking.ordersBlocked, false)
  assert.equal(taking.backBy, null)
  assert.deepEqual(taking.holiday, { title: 'Dashain', startsOn: '2027-10-06', endsOn: '2027-10-16', orders: 'accepted', dispatchFrom: '2027-10-17' })
  assert.equal(taking.strip, HOLIDAY_STRIP_ACCEPTED('Dashain', 'Sunday 17 October'))

  const ahead = storeConfigMode(base({ closed: true, startsAt: '2027-10-12T22:00', holiday: dashain() }), new Date('2027-10-01T00:00:00Z'))
  assert.equal(ahead.kind, 'open')                       // a closing next week does not close the apps today
  assert.equal(ahead.backBy, null)
  assert.equal(ahead.holiday.dispatchFrom, null)
})

// ── The bot (Task 3) ──────────────────────────────────────────────────────

test('maintenance off clears the schedule and the holiday', () => {
  const m = base({ closed: true, title: 'Back soon', message: 'Stock count', backBy: '2027-10-06T22:00', startsAt: '2027-10-05T22:00', endsAt: '2027-10-06T08:00', holiday: dashain() })
  const off = maintenanceNext(m, 'off')
  assert.deepEqual(off, { ...m, closed: false, ordersPaused: false, startsAt: '', endsAt: '', holiday: null })
  // Nothing is left that could close the store or block orders at any later moment.
  assert.deepEqual(siteBoundaries(off), [])
  for (const at of ['2027-10-05T18:00:00Z', '2027-10-06T00:00:00Z', '2027-10-10T00:00:00Z', '2027-10-20T00:00:00Z']) {
    const mode = effectiveSiteMode(off, new Date(at))
    assert.equal(mode.kind, 'open')
    assert.equal(mode.strip, null)
  }
})

test('maintenance on acts now even when a start time was set', () => {
  const m = base({ ordersPaused: true, startsAt: '2027-10-12T22:00', endsAt: '2027-10-13T08:00', holiday: dashain() })
  const now = new Date('2027-10-01T00:00:00Z')
  assert.equal(effectiveSiteMode(m, now).kind, 'open')
  const on = maintenanceNext(m, 'on')
  assert.equal(effectiveSiteMode(on, now).kind, 'closed')
  assert.equal(on.startsAt, '')
  assert.equal(on.endsAt, '')
  assert.deepEqual(on.holiday, m.holiday)                // "on" does not touch the holiday
  const pause = maintenanceNext(m, 'pause')
  assert.equal(effectiveSiteMode(pause, now).kind, 'paused')
  assert.equal(pause.closed, false)
})

test('holiday off keeps the maintenance switches', () => {
  const m = base({ closed: true, startsAt: '2027-10-12T22:00', endsAt: '2027-10-13T08:00', message: 'Stock count', holiday: dashain() })
  assert.deepEqual(holidayNext(m, 'off'), { ...m, holiday: null })
})

test('the status names a scheduled closing', () => {
  const m = base({ closed: true, startsAt: '2027-10-06T22:00', endsAt: '2027-10-07T06:00' })
  assert.equal(
    statusText(m, new Date('2027-10-01T00:00:00Z')),
    'Store open\nStore closes at Wednesday 6 October, 10:00 pm\nStore reopens at Thursday 7 October, 6:00 am',
  )
  assert.equal(statusText(m, new Date('2027-10-06T18:00:00Z')), 'Store closed for maintenance\nStore reopens at Thursday 7 October, 6:00 am')
})

test('the bot writes what maintenanceNext and holidayNext give, and reports statusText', () => {
  const text = readFileSync(fileURLToPath(new URL('./bot-commands.ts', import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
  assert.match(text, /import \{ maintenanceNext, holidayNext, statusText \} from '@\/lib\/site-mode'/)
  assert.match(text, /const next = maintenanceNext\(current, want\)\n\s+await writeMaintenance\(next\)/)
  assert.match(text, /const next = holidayNext\(current, 'off'\)\n\s+await writeMaintenance\(next\)/)
  // Both changes ask first, and both rebuild the storefront.
  assert.equal(text.match(/Send "yes" within 2 minutes to do it\.`, confirm: true \}/g).length, 3)   // maintenance, holiday, order status
  assert.match(text, /async function writeMaintenance[\s\S]*?revalidatePath\('\/', 'layout'\)\n\}/)
  assert.match(text, /case 'holiday': return holidayCommand\(arg, confirmed\)/)
  // The raw switches are not spread by hand any more.
  assert.doesNotMatch(text, /closed: want === 'on'/)
})

// ── Fixes from review ────────────────────────────────────────────────────────

import { dropEndedWindow, END_PASSED } from './site-mode.ts'

test('a closing whose end time has passed is refused, and one with no switch on is not', () => {
  const now = new Date('2027-10-07T06:00:00Z')   // 11:45 in Nepal
  const posted = over => ({ closed: true, ordersPaused: false, title: '', message: '', backBy: '', startsAt: '', endsAt: '', holiday: null, ...over })
  assert.equal(END_PASSED, 'The end time has already passed.')
  assert.deepEqual(validateMaintenance(posted({ endsAt: '2027-10-07T11:00' }), now, MAINTENANCE_DEFAULTS), { error: END_PASSED })
  assert.deepEqual(validateMaintenance(posted({ endsAt: '2027-10-07T11:45' }), now, MAINTENANCE_DEFAULTS), { error: END_PASSED })
  assert.deepEqual(validateMaintenance(posted({ closed: false, ordersPaused: true, startsAt: '2027-10-06T08:00', endsAt: '2027-10-06T22:00' }), now, MAINTENANCE_DEFAULTS), { error: END_PASSED })
  assert.ok('value' in validateMaintenance(posted({ endsAt: '2027-10-07T11:46' }), now, MAINTENANCE_DEFAULTS))
  // With both switches off the times do nothing, so they are not refused.
  assert.ok('value' in validateMaintenance(posted({ closed: false, endsAt: '2027-10-07T11:00' }), now, MAINTENANCE_DEFAULTS))
  // The bot's "on" and "pause" clear the schedule: what they write is always a valid value.
  const ended = base({ closed: true, startsAt: '2027-10-06T08:00', endsAt: '2027-10-06T22:00' })
  for (const want of ['on', 'pause', 'off']) {
    assert.ok('value' in validateMaintenance(maintenanceNext(ended, want), now, ended), want)
  }
})

test('a key that is not sent keeps what is stored, and an explicit empty value clears', () => {
  const now = new Date('2027-10-01T06:00:00Z')
  const stored = base({ closed: true, title: 'T', message: 'M', backBy: '2027-10-06T22:00', startsAt: '2027-10-05T08:00', endsAt: '2027-10-06T22:00', holiday: dashain() })
  // An old browser tab posts the five old keys.
  const old = validateMaintenance({ closed: true, ordersPaused: false, title: 'New', message: '', backBy: '' }, now, stored)
  assert.deepEqual(old.value, { ...stored, title: 'New', message: '', backBy: '' })
  // Nothing sent at all keeps everything.
  assert.deepEqual(validateMaintenance({}, now, stored).value, stored)
  // Explicit empties clear.
  const cleared = validateMaintenance({ startsAt: '', endsAt: '', holiday: null }, now, stored)
  assert.deepEqual(cleared.value, { ...stored, startsAt: '', endsAt: '', holiday: null })
  // With nothing stored, missing keys are the defaults, as before.
  assert.deepEqual(validateMaintenance({ closed: false }, now, MAINTENANCE_DEFAULTS).value, MAINTENANCE_DEFAULTS)
})

test('a stored closing that has ended is not carried into a later save', () => {
  const now = new Date('2027-10-07T06:00:00Z')
  const stored = base({ closed: true, title: 'T', startsAt: '2027-10-06T08:00', endsAt: '2027-10-06T22:00', holiday: dashain() })
  assert.deepEqual(dropEndedWindow(stored, now), { ...stored, closed: false, ordersPaused: false, startsAt: '', endsAt: '' })
  // The store is open either way.
  assert.equal(effectiveSiteMode(stored, now).kind, effectiveSiteMode(dropEndedWindow(stored, now), now).kind)
  // One still running, one not begun, and switches with no end are left alone.
  for (const m of [
    base({ closed: true, startsAt: '2027-10-06T08:00', endsAt: '2027-10-08T22:00' }),
    base({ ordersPaused: true, startsAt: '2027-10-09T08:00', endsAt: '2027-10-10T22:00' }),
    base({ closed: true }),
    base({ endsAt: '2027-10-06T22:00' }),
  ]) assert.equal(dropEndedWindow(m, now), m)
  // An old tab that closes the store over an ended window closes it now, with no schedule.
  const old = validateMaintenance({ closed: true, ordersPaused: false, title: '', message: '', backBy: '' }, now, stored)
  assert.equal(old.value.closed, true)
  assert.deepEqual([old.value.startsAt, old.value.endsAt], ['', ''])
  // And one that sends nothing about the switches does not bring the ended closing back.
  assert.equal(validateMaintenance({ title: 'x' }, now, stored).value.closed, false)
})
