// Working time in Nepal (UTC+5:45). Pure, no imports: routes import it by relative path, the score
// job directly. A working day is a whole Nepal calendar day, midnight to midnight, that is neither a
// Saturday nor in the admin's holiday list (YYYY-MM-DD). Time on any other day does not count.
// Seller deadlines and the score's lead time use this; calendar time is used for everything a seller
// cannot influence by being closed.

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000
/** Holidays hold at most 60 dates, so a walk this long means no working day is left. */
const MAX_DAYS = 400

const ms = t => {
  const v = t instanceof Date ? t.getTime() : t
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`not an instant: ${t}`)
  return v
}

/** The Nepal calendar day an instant falls in, as a day count since 1970-01-01. */
const nepalDayIndex = t => Math.floor((t + NEPAL_OFFSET_MS) / DAY_MS)
/** The instant (UTC ms) at which a Nepal day starts. */
const dayStart = index => index * DAY_MS - NEPAL_OFFSET_MS
const dayName = index => new Date(index * DAY_MS).toISOString().slice(0, 10)

function working(index, holidays) {
  return isWorkingDay(dayName(index), holidays)
}

/** false for a Saturday and for a listed date. `nepalDay` is 'YYYY-MM-DD'. */
export function isWorkingDay(nepalDay, holidays) {
  const d = new Date(`${nepalDay}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) throw new Error(`not a day: ${nepalDay}`)
  if (d.getUTCDay() === 6) return false
  return !(holidays ?? []).includes(nepalDay)
}

/** Hours of working days between two instants; 0 when b <= a. May be fractional. */
export function workingHoursBetween(a, b, holidays) {
  const from = ms(a)
  const to = ms(b)
  if (to <= from) return 0
  let total = 0
  for (let i = nepalDayIndex(from); i <= nepalDayIndex(to); i++) {
    if (!working(i, holidays)) continue
    const start = Math.max(from, dayStart(i))
    const end = Math.min(to, dayStart(i + 1))
    if (end > start) total += end - start
  }
  return total / HOUR_MS
}

/** The instant at which that many working hours have passed since `from`. */
export function addWorkingHours(from, hours, holidays) {
  if (typeof hours !== 'number' || !Number.isFinite(hours) || hours < 0) throw new Error(`not a number of hours: ${hours}`)
  let at = ms(from)
  let left = hours * HOUR_MS
  if (left === 0) return new Date(at)
  const first = nepalDayIndex(at)
  for (let i = first; i < first + MAX_DAYS; i++) {
    if (!working(i, holidays)) continue
    const start = Math.max(at, dayStart(i))
    const room = dayStart(i + 1) - start
    if (left <= room) return new Date(start + left)
    left -= room
    at = dayStart(i + 1)
  }
  throw new Error(`no working day within ${MAX_DAYS} days`)
}

/** addWorkingHours(from, days * 24, holidays). */
export function addWorkingDays(from, days, holidays) {
  return addWorkingHours(from, days * 24, holidays)
}
