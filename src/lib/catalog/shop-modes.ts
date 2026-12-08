// A shop's holiday and maintenance: the limits checked when one is saved, ended or switched on.
// What is in effect at a moment is shopMode in shop-state.ts. Pure and import-free (each pure
// catalog module keeps its own copies of the small date helpers; one test holds them equal), so
// node --test runs it as it is.

export const HOLIDAY_MAX_DAYS = 30
export const HOLIDAY_COOLDOWN_DAYS = 7
export const HOLIDAY_YEAR_MAX_DAYS = 60
export const VENDOR_MAINTENANCE_HOURS = 72
export const VENDOR_MAINTENANCE_WINDOW_DAYS = 7
export const VENDOR_MAINTENANCE_REST_HOURS = 24

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** A copy of site-mode.ts's nepalDayOf; exported for the agreement test. */
export function _nepalDay(at: Date): string {
  return new Date(at.getTime() + NEPAL_OFFSET_MS).toISOString().slice(0, 10)
}

/** A copy of site-mode.ts's addDays; exported for the agreement test. */
export function _addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
}

/** A copy of site-mode.ts's formatNepalDay; exported for the agreement test. */
export function _formatNepalDay(day: string, now: Date): string {
  const d = new Date(`${day}T00:00:00Z`)
  const year = day.slice(0, 4)
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year === _nepalDay(now).slice(0, 4) ? '' : ` ${year}`}`
}

const dayStartMs = (day: string) => Date.parse(`${day}T00:00:00Z`) - NEPAL_OFFSET_MS
const isDay = (v: unknown): v is string => {
  if (typeof v !== 'string' || !DAY_RE.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}
const daysInclusive = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1

/** The mode columns of a shop, as shop-state.ts's ShopModeFacts (declared again: no import). */
export interface ShopModeFacts {
  holidayStart?: string | null
  holidayEnd?: string | null
  holidayCutoff?: Date | null
  /**
   * A holiday ahead whose order cutoff has passed: since when the shop has been closed by it
   * (closedSince). From then on the holiday is not moved or removed for free.
   */
  holidayClosedSince?: Date | null
  maintenanceSince?: Date | null
  maintenanceUntil?: Date | null
  maintenanceBy?: 'VENDOR' | 'ADMIN' | null
}

/** A row of shop_holidays. `endDay` is the day it really ended once it was ended early. */
export interface HeldHoliday { startDay: string; endDay: string; cancelledAt: Date | null }

/** A row of shop_maintenances, with the `until` it was given when it is the one still open. */
export interface MaintenanceRun {
  startedAt: Date
  endedAt: Date | null
  until: Date | null
  setBy: 'VENDOR' | 'ADMIN'
  endedBy: 'VENDOR' | 'ADMIN' | 'EXPIRED' | null
}

export const HOLD_REFUSAL = 'Bala Pasa has closed this shop. Contact us to reopen it.'
export const PLATFORM_LISTINGS_OFF = 'While the website shows only your own shop, close the whole store instead: Admin, Settings, Store status.'

export const HOLIDAY_REFUSALS = {
  badDate: 'Choose the first and the last day of your holiday.',
  running: 'Your holiday has started. End it first to change it.',
  past: 'A holiday starts tomorrow at the earliest.',
  tooLong: `A holiday can be 1 to ${HOLIDAY_MAX_DAYS} days long.`,
  coolDown: (date: string) => `Your next holiday can start on ${date} at the earliest: ${HOLIDAY_COOLDOWN_DAYS} days after your last one ended.`,
  yearCap: (left: number) => (left > 0
    ? `You have ${left} holiday ${left === 1 ? 'day' : 'days'} left this year, of ${HOLIDAY_YEAR_MAX_DAYS}.`
    : `You have used all ${HOLIDAY_YEAR_MAX_DAYS} holiday days of this year.`),
  none: 'This shop has no holiday set.',
  changeAfterCutoff: (date: string) => `Your shop has already stopped taking orders for this holiday, so changing it ends it today. A new one can start on ${date} at the earliest.`,
}

export const MAINTENANCE_REFUSALS = {
  shortFixes: 'Maintenance is for short fixes. To close for longer, schedule a holiday.',
  onHoliday: 'Your shop is already closed for your holiday.',
} as const

/** The open-orders refusal of a holiday's start. */
export const HOLIDAY_OPEN_ORDERS = (date: string) => `You have website orders to hand over by ${date}. Start your holiday after that, or finish them first.`

// ── Holidays ─────────────────────────────────────────────────────────────────

/** A holiday that was really held, up to today: not cancelled, and its first day has begun. */
function heldRange(row: HeldHoliday, today: string): { from: string; to: string } | null {
  if (row.cancelledAt || !isDay(row.startDay) || !isDay(row.endDay)) return null
  if (row.startDay > today) return null
  const to = row.endDay < today ? row.endDay : today
  return to >= row.startDay ? { from: row.startDay, to } : null
}

/** The holiday days actually held in that Nepal year ('YYYY'), a running one counted up to today. */
export function heldDays(rows: HeldHoliday[], year: string, today: string): number {
  const first = `${year}-01-01`
  const last = `${year}-12-31`
  let total = 0
  for (const row of rows) {
    const r = heldRange(row, today)
    if (!r) continue
    const from = r.from > first ? r.from : first
    const to = r.to < last ? r.to : last
    if (to >= from) total += daysInclusive(from, to)
  }
  return total
}

/** The holiday days actually held on or after `fromDay` and up to `toDay`, for piece 4's score window. */
export function heldDaysBetween(rows: HeldHoliday[], fromDay: string, toDay: string): number {
  let total = 0
  for (const row of rows) {
    const r = heldRange(row, toDay)
    if (!r) continue
    const from = r.from > fromDay ? r.from : fromDay
    const to = r.to < toDay ? r.to : toDay
    if (to >= from) total += daysInclusive(from, to)
  }
  return total
}

function holidayRunning(f: ShopModeFacts, today: string): boolean {
  return isDay(f.holidayStart) && isDay(f.holidayEnd) && f.holidayStart <= today && today <= f.holidayEnd
}

/**
 * The first day a holiday may start after one that ended on `lastEnd`: the shop is open for the
 * whole cool-down, so with an order cutoff (`closesOn`) it is the first day whose cutoff falls
 * after the 7 days, and with none it is the 8th day.
 */
export function nextHolidayStart(lastEnd: string, closesOn?: (start: string) => string | null): string {
  const free = _addDays(lastEnd, HOLIDAY_COOLDOWN_DAYS)
  const closes = (day: string) => { const c = closesOn ? closesOn(day) : null; return isDay(c) && c < day ? c : day }
  let earliest = _addDays(free, 1)
  for (let i = 0; i < 60 && closes(earliest) <= free; i++) earliest = _addDays(earliest, 1)
  return earliest
}

/**
 * The dates a vendor sent for a holiday, or why they are refused. In this order: well-formed
 * dates; a running holiday is never replaced; tomorrow at the earliest; 1 to 30 days; 7 days
 * after the last holiday that was held really ended; 60 held days a year (a holiday that crosses
 * a new year counts each part in its own year). An upcoming holiday of the shop is replaced by
 * the caller, so it is not in the way here.
 */
export function validateHoliday(
  input: unknown,
  ctx: {
    now: Date; current: ShopModeFacts; history: HeldHoliday[]
    /** The Nepal day a holiday starting on `start` would stop the shop's new orders (its cutoff, never before today); none for a shop with no cutoff. */
    closesOn?: (start: string) => string | null
  },
): { start: string; end: string } | { error: string } {
  const body = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
  const { start, end } = body
  if (!isDay(start) || !isDay(end)) return { error: HOLIDAY_REFUSALS.badDate }
  const today = _nepalDay(ctx.now)
  if (holidayRunning(ctx.current, today)) return { error: HOLIDAY_REFUSALS.running }
  if (start <= today) return { error: HOLIDAY_REFUSALS.past }
  if (end < start || daysInclusive(start, end) > HOLIDAY_MAX_DAYS) return { error: HOLIDAY_REFUSALS.tooLong }

  // The holiday being replaced has already closed the shop (its order cutoff passed): the days
  // closed so far are held days, ending today, and the replacement is checked with them counted.
  const given = givenUp(ctx.current, ctx.now)
  const history = given ? [...ctx.history.filter(row => !(row.cancelledAt === null && row.startDay === ctx.current.holidayStart)), given] : ctx.history

  let lastEnd: string | null = null
  for (const row of history) {
    const r = heldRange(row, today)
    if (r && (lastEnd === null || r.to > lastEnd)) lastEnd = r.to
  }
  if (lastEnd !== null) {
    // The shop must be open for the whole cool-down: the day its orders stop counts, not only the first day.
    const earliest = nextHolidayStart(lastEnd, ctx.closesOn)
    if (start < earliest) {
      const date = _formatNepalDay(earliest, ctx.now)
      return { error: given ? HOLIDAY_REFUSALS.changeAfterCutoff(date) : HOLIDAY_REFUSALS.coolDown(date) }
    }
  }

  for (let year = Number(start.slice(0, 4)); year <= Number(end.slice(0, 4)); year++) {
    const y = String(year)
    const from = start > `${y}-01-01` ? start : `${y}-01-01`
    const to = end < `${y}-12-31` ? end : `${y}-12-31`
    const used = heldDays(history, y, today)
    if (used + daysInclusive(from, to) > HOLIDAY_YEAR_MAX_DAYS) {
      return { error: HOLIDAY_REFUSALS.yearCap(Math.max(0, HOLIDAY_YEAR_MAX_DAYS - used)) }
    }
  }
  return { start, end }
}

/**
 * Why a holiday may not start on `start`: the shop has a website order whose hand-over deadline
 * falls on that day or after it. Null when it may (and always with no open order). It covers the
 * orders that exist when the holiday is saved; orderCutoff covers those placed after.
 */
export function holidayStartRefusal(start: string, latestHandOverBy: Date | null, now: Date): string | null {
  if (!latestHandOverBy || !Number.isFinite(latestHandOverBy.getTime())) return null
  const due = _nepalDay(latestHandOverBy)
  return due >= start ? HOLIDAY_OPEN_ORDERS(_formatNepalDay(due, now)) : null
}

/** A copy of scripts/vendor/working-time.mjs's rule: not a Saturday, not a listed day. */
function isWorkingIndex(index: number, holidays: string[]): boolean {
  const d = new Date(index * DAY_MS)
  return d.getUTCDay() !== 6 && !holidays.includes(d.toISOString().slice(0, 10))
}

/**
 * From this instant on a new website order could not be handed over before the holiday starts,
 * so the shop takes none. With `windows` null (a shop with no seller deadlines) it is 00:00 Nepal
 * on the first day. Otherwise it is the first day's midnight minus the accept window and the
 * hand-over days, walked backwards through working time (Saturdays and `holidays` do not count):
 * an order placed before it has its latest hand-over before the holiday, one placed at it or
 * after would be due inside. With no working time to walk through (more than a year), the cutoff
 * is the start.
 */
export function orderCutoff(holidayStart: string, windows: { acceptHours: number; handoverDays: number } | null, holidays: string[]): Date {
  const start = dayStartMs(holidayStart)
  if (!windows) return new Date(start)
  let left = (Math.max(0, windows.acceptHours) + Math.max(0, windows.handoverDays) * 24) * HOUR_MS
  if (!(left > 0)) return new Date(start)
  let at = start
  // The Nepal day that ends at `at`.
  let index = Math.floor((at + NEPAL_OFFSET_MS) / DAY_MS) - 1
  for (let walked = 0; walked < 400; walked++, index--) {
    const from = index * DAY_MS - NEPAL_OFFSET_MS
    if (!isWorkingIndex(index, holidays)) { at = from; continue }
    if (left <= DAY_MS) {
      let cutoff = at - left
      // Landed on a midnight: an order placed on the Saturday or listed day just before it would
      // start its clock at that same midnight, so the cutoff is where that run of days begins.
      if (left === DAY_MS) {
        for (let before = index - 1; before > index - 400 && !isWorkingIndex(before, holidays); before--) cutoff -= DAY_MS
      }
      return new Date(cutoff)
    }
    left -= DAY_MS
    at = from
  }
  return new Date(start)
}

/**
 * Since when a holiday ahead has kept the shop closed: its order cutoff, or the moment it was
 * saved when that was later. Null while the cutoff is still ahead (and with no cutoff at all), so
 * changing or removing the holiday before then costs nothing.
 */
export function closedSince(cutoff: Date | null | undefined, savedAt: Date | null | undefined, now: Date): Date | null {
  if (!cutoff || !Number.isFinite(cutoff.getTime()) || cutoff.getTime() > now.getTime()) return null
  if (savedAt && Number.isFinite(savedAt.getTime()) && savedAt.getTime() > cutoff.getTime()) {
    return new Date(Math.min(savedAt.getTime(), now.getTime()))
  }
  return cutoff
}

/**
 * A holiday that has not begun but has already closed the shop, given up today (changed, removed
 * or ended by the admin): the held days it leaves behind, from the day the shop closed to today.
 * Null for a holiday that has begun, and for one whose cutoff has not passed.
 */
function givenUp(f: ShopModeFacts, now: Date): HeldHoliday | null {
  const today = _nepalDay(now)
  const since = f.holidayClosedSince
  if (!isDay(f.holidayStart) || f.holidayStart <= today) return null
  if (!since || !Number.isFinite(since.getTime()) || since.getTime() > now.getTime()) return null
  return { startDay: _nepalDay(since), endDay: today, cancelledAt: null }
}

/** What giving up the shop's holiday now would cost: the held days counted, and the first day they count from. Null when it is free. */
export function givingUpCost(f: ShopModeFacts, now: Date, closesOn?: (start: string) => string | null): { days: number; from: string; nextFrom: string } | null {
  const given = givenUp(f, now)
  if (!given) return null
  return { days: daysInclusive(given.startDay, given.endDay), from: given.startDay, nextFrom: nextHolidayStart(given.endDay, closesOn) }
}

/**
 * Ending or removing the shop's holiday. Before its first day begins the history row is
 * cancelled and counts for nothing, unless its order cutoff has passed (holidayClosedSince):
 * then the row is kept as the days the shop was closed, up to today. From 00:00 on the first day it is never cancelled: its last
 * day becomes today's Nepal day (never before its first, never after its planned last), so today
 * counts as held and the cool-down runs from today.
 */
export function endHoliday(f: ShopModeFacts, now: Date): { holidayStart: null; holidayEnd: null; history: { endDay: string; cancel: false; startDay?: string } | { cancel: true } } {
  const today = _nepalDay(now)
  const start = isDay(f.holidayStart) ? f.holidayStart : null
  // Not begun, but its order cutoff has passed: the days the shop has been closed are held days.
  const given = givenUp(f, now)
  if (given) return { holidayStart: null, holidayEnd: null, history: { startDay: given.startDay, endDay: given.endDay, cancel: false } }
  if (!start || today < start) return { holidayStart: null, holidayEnd: null, history: { cancel: true } }
  const planned = isDay(f.holidayEnd) && f.holidayEnd >= start ? f.holidayEnd : start
  return { holidayStart: null, holidayEnd: null, history: { endDay: today < planned ? today : planned, cancel: false } }
}

// ── Vendor maintenance ───────────────────────────────────────────────────────

/** When a run really ended, as far as `now` knows: an open one has run to its `until`, or to now. */
function runEnd(run: MaintenanceRun, now: Date): number {
  if (run.endedAt) return run.endedAt.getTime()
  const until = run.until ? run.until.getTime() : now.getTime()
  return Math.min(now.getTime(), until)
}

/** The hours of vendor maintenance in the rolling window that ends now. Admin holds never count. */
export function maintenanceHoursUsed(history: MaintenanceRun[], now: Date): number {
  const from = now.getTime() - VENDOR_MAINTENANCE_WINDOW_DAYS * DAY_MS
  let used = 0
  for (const run of history) {
    if (run.setBy !== 'VENDOR') continue
    const start = Math.max(run.startedAt.getTime(), from)
    const end = Math.min(runEnd(run, now), now.getTime())
    if (end > start) used += end - start
  }
  return used / HOUR_MS
}

/** The hours a vendor maintenance switched on now could run: what is left of 72 in the last 7 days. */
export function maintenanceHoursLeft(history: MaintenanceRun[], now: Date): number {
  return Math.max(0, VENDOR_MAINTENANCE_HOURS - maintenanceHoursUsed(history, now))
}

/**
 * Whether a vendor may switch maintenance on now, and until when it then runs. Refused while a
 * holiday is in effect, when the last 7 days already hold 72 hours of it, and for 24 hours after
 * one ran out by itself. Otherwise it runs for the hours that are left, so switching it off and
 * on never resets the clock.
 */
export function validateMaintenanceOn(history: MaintenanceRun[], now: Date, ctx: { holidayInEffect: boolean }): { until: Date } | { error: string } {
  if (ctx.holidayInEffect) return { error: MAINTENANCE_REFUSALS.onHoliday }
  const left = maintenanceHoursLeft(history, now)
  if (left <= 0) return { error: MAINTENANCE_REFUSALS.shortFixes }
  let lastExpiry: number | null = null
  for (const run of history) {
    if (run.setBy !== 'VENDOR') continue
    // Ran out by itself: recorded so, or still open with its end behind us (closed lazily).
    const expired = run.endedBy === 'EXPIRED' || (!run.endedAt && run.until !== null && run.until.getTime() <= now.getTime())
    if (!expired) continue
    const at = run.endedAt ? run.endedAt.getTime() : (run.until as Date).getTime()
    if (lastExpiry === null || at > lastExpiry) lastExpiry = at
  }
  if (lastExpiry !== null && now.getTime() - lastExpiry < VENDOR_MAINTENANCE_REST_HOURS * HOUR_MS) {
    return { error: MAINTENANCE_REFUSALS.shortFixes }
  }
  return { until: new Date(now.getTime() + left * HOUR_MS) }
}
