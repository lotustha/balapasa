// What the whole website's maintenance and holiday settings mean at a given moment. Pure and
// import-free (type imports only): `node --test` loads it directly, and a value import from another
// .ts file would not resolve there. Every rule takes `now`.
//
// Time: a 'YYYY-MM-DDTHH:mm' string and a 'YYYY-MM-DD' day are Nepal time (UTC+5:45), converted by
// fixed-offset arithmetic, never by the host's or the browser's zone. Dates shown to people use fixed
// English names, so the server and the browser always write the same words.
import type { Maintenance, SiteHoliday } from './site-settings-shared'

export const SITE_HOLIDAY_MAX_DAYS = 30
export const NOTICE_DAYS_MAX = 14
const NOTICE_DAYS_DEFAULT = 3
const TITLE_MAX = 80
const MESSAGE_MAX = 400
const HOLIDAY_TITLE_MAX = 40
const HOLIDAY_MESSAGE_MAX = 300

// Copies of site-settings-shared's values (this module cannot import them); a test holds they agree.
export const MAINTENANCE_FALLBACK_TITLE = "We'll be back soon"
export const MAINTENANCE_FALLBACK_MESSAGE = 'The store is closed for a short while for maintenance. Please check back shortly.'
export const ORDERS_PAUSED_FALLBACK_MESSAGE = 'We are not taking new orders right now. Please check back shortly.'
/** The heading the checkout page already shows while ordering is paused. */
export const ORDERS_PAUSED_TITLE = 'Ordering is paused'
/** Used only if a stored holiday has an empty title (the validator refuses one). */
const HOLIDAY_FALLBACK_TITLE = 'Holiday'

// ── The customer copy (spec, "Site modes: copy") ──────────────────────────
export const HOLIDAY_STRIP_PAUSED = (title: string, firstDay: string, lastDay: string) =>
  `${title}: we are closed from ${firstDay} to ${lastDay} and are not taking orders. You can still browse and save items.`
export const HOLIDAY_STRIP_ACCEPTED = (title: string, dispatchDay: string) =>
  `${title}: orders placed now are sent from ${dispatchDay}.`
export const HOLIDAY_STRIP_ANNOUNCE = (title: string, firstDay: string, lastDay: string, ordersPaused: boolean) =>
  `${title}: we are closed from ${firstDay} to ${lastDay}.${ordersPaused ? ' Orders placed before then are sent as usual.' : ''}`
export const HOLIDAY_CHECKOUT_AGAIN = (againDay: string) => `We take orders again on ${againDay}.`
export const HOLIDAY_SATURDAY_WARNING = 'Sellers do not send parcels on Saturdays. Seller items are sent from the next working day.'

// ── Nepal time ────────────────────────────────────────────────────────────
const DAY_MS = 86_400_000
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?)?$/

function parseLocal(local: string): { day: string; hh: number; mm: number } | null {
  if (typeof local !== 'string') return null
  const r = LOCAL_RE.exec(local)
  if (!r) return null
  const day = `${r[1]}-${r[2]}-${r[3]}`
  const d = new Date(`${day}T00:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== day) return null
  const hh = r[4] === undefined ? 0 : Number(r[4])
  const mm = r[5] === undefined ? 0 : Number(r[5])
  const ss = r[6] === undefined ? 0 : Number(r[6])
  if (hh > 23 || mm > 59 || ss > 59) return null
  return { day, hh, mm }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 'YYYY-MM-DD' (00:00), 'YYYY-MM-DDTHH:mm', or with ':ss' / ':ss.sss' (ignored), as Nepal time. null when malformed. */
export function nepalInstant(local: string): Date | null {
  const p = parseLocal(local)
  if (!p) return null
  return new Date(Date.parse(`${p.day}T00:00:00Z`) + (p.hh * 60 + p.mm) * 60_000 - NEPAL_OFFSET_MS)
}

/** Any accepted form as 'YYYY-MM-DDTHH:mm'; '' (and anything malformed) gives ''. */
export function normalizeNepalTime(local: string): string {
  const p = parseLocal(local)
  return p ? `${p.day}T${pad(p.hh)}:${pad(p.mm)}` : ''
}

/** The Nepal calendar day an instant falls in. */
export function nepalDayOf(at: Date): string {
  return new Date(at.getTime() + NEPAL_OFFSET_MS).toISOString().slice(0, 10)
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
}

const dayStart = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - NEPAL_OFFSET_MS)
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)
const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()

function yearSuffix(day: string, now: Date): string {
  const year = day.slice(0, 4)
  return year === nepalDayOf(now).slice(0, 4) ? '' : ` ${year}`
}

/** 'Tuesday 6 October'; ' 2027' is added when the day is not in now's Nepal year. */
export function formatNepalDay(day: string, now: Date): string {
  const d = new Date(`${day}T00:00:00Z`)
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${yearSuffix(day, now)}`
}

/** '6 October' (no weekday; the year as above), for short tags. */
export function formatNepalDate(day: string, now: Date): string {
  const d = new Date(`${day}T00:00:00Z`)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${yearSuffix(day, now)}`
}

/** 'Tuesday 6 October, 10:00 pm', in Nepal time. */
export function formatNepalTime(at: Date, now: Date): string {
  const local = new Date(at.getTime() + NEPAL_OFFSET_MS)
  const h = local.getUTCHours()
  const clock = `${h % 12 === 0 ? 12 : h % 12}:${pad(local.getUTCMinutes())} ${h < 12 ? 'am' : 'pm'}`
  return `${formatNepalDay(nepalDayOf(at), now)}, ${clock}`
}

// ── What is in effect ─────────────────────────────────────────────────────
export type SiteModeKind = 'open' | 'closed' | 'paused' | 'holiday'

export interface SiteMode {
  kind: SiteModeKind
  ordersBlocked: boolean
  title: string                 // the admin's, or the fallback for the kind ('' while open)
  message: string               // the admin's, or the fallback for the kind ('' while open)
  backByLabel: string | null    // from endsAt when set, else backBy
  dispatchFrom: string | null   // Nepal day, only during a holiday that takes orders
  strip: string | null          // the one-line strip, null when none
  nextChangeAt: Date | null     // the next boundary after now
}

/** The window [startsAt, endsAt) both switches share; '' (or a malformed value) is unbounded. */
function inWindow(m: Maintenance, now: Date): boolean {
  const start = m.startsAt ? nepalInstant(m.startsAt) : null
  const end = m.endsAt ? nepalInstant(m.endsAt) : null
  if (start && now.getTime() < start.getTime()) return false
  if (end && now.getTime() >= end.getTime()) return false
  return true
}

const holidayTitle = (h: SiteHoliday) => h.title.trim() || HOLIDAY_FALLBACK_TITLE
const againDay = (h: SiteHoliday) => addDays(h.endsOn, 1)

function holidayInEffect(h: SiteHoliday, now: Date): boolean {
  const t = now.getTime()
  return t >= dayStart(h.startsOn).getTime() && t < dayStart(againDay(h)).getTime()
}

function holidayAnnounced(h: SiteHoliday, now: Date): boolean {
  if (h.noticeDays <= 0) return false
  const t = now.getTime()
  return t >= dayStart(addDays(h.startsOn, -h.noticeDays)).getTime() && t < dayStart(h.startsOn).getTime()
}

function backByLabelOf(m: Maintenance, now: Date): string | null {
  const at = (m.endsAt && nepalInstant(m.endsAt)) || (m.backBy && nepalInstant(m.backBy)) || null
  return at ? formatNepalTime(at, now) : null
}

function holidayStrip(h: SiteHoliday, now: Date): string {
  return h.orders === 'paused'
    ? HOLIDAY_STRIP_PAUSED(holidayTitle(h), formatNepalDay(h.startsOn, now), formatNepalDay(h.endsOn, now))
    : HOLIDAY_STRIP_ACCEPTED(holidayTitle(h), formatNepalDay(againDay(h), now))
}

/** Precedence: closed in window, paused in window, holiday in effect, holiday announced, open. */
export function effectiveSiteMode(m: Maintenance, now: Date): SiteMode {
  const backByLabel = backByLabelOf(m, now)
  const after = siteBoundaries(m).filter(b => b.getTime() > now.getTime())
  const nextChangeAt = after.length ? after[0] : null
  const common = { backByLabel, nextChangeAt }

  if ((m.closed || m.ordersPaused) && inWindow(m, now)) {
    if (m.closed) {
      return { kind: 'closed', ordersBlocked: true, title: m.title.trim() || MAINTENANCE_FALLBACK_TITLE,
        message: m.message.trim() || MAINTENANCE_FALLBACK_MESSAGE, dispatchFrom: null, strip: null, ...common }
    }
    const message = m.message.trim() || ORDERS_PAUSED_FALLBACK_MESSAGE
    return { kind: 'paused', ordersBlocked: true, title: m.title.trim() || ORDERS_PAUSED_TITLE,
      message, dispatchFrom: null, strip: message, ...common }
  }

  const h = m.holiday
  if (h && holidayInEffect(h, now)) {
    const strip = holidayStrip(h, now)
    const paused = h.orders === 'paused'
    return { kind: 'holiday', ordersBlocked: paused, title: holidayTitle(h), message: h.message.trim() || strip,
      dispatchFrom: paused ? null : againDay(h), strip, ...common }
  }

  const strip = h && holidayAnnounced(h, now)
    ? HOLIDAY_STRIP_ANNOUNCE(holidayTitle(h), formatNepalDay(h.startsOn, now), formatNepalDay(h.endsOn, now), h.orders === 'paused')
    : null
  return { kind: 'open', ordersBlocked: false, title: '', message: '', dispatchFrom: null, strip, ...common }
}

/** Every instant at which what is in effect may change, sorted, without repeats. */
export function siteBoundaries(m: Maintenance): Date[] {
  const out: Date[] = []
  if (m.closed || m.ordersPaused) {
    for (const v of [m.startsAt, m.endsAt]) {
      const at = v ? nepalInstant(v) : null
      if (at) out.push(at)
    }
  }
  const h = m.holiday
  if (h) {
    if (h.noticeDays > 0) out.push(dayStart(addDays(h.startsOn, -h.noticeDays)))
    out.push(dayStart(h.startsOn), dayStart(againDay(h)))
  }
  const seen = new Set<number>()
  return out.sort((a, b) => a.getTime() - b.getTime()).filter(d => !seen.has(d.getTime()) && !!seen.add(d.getTime()))
}

/** The latest of `times` at or before now, or null. */
export function latestBoundary(times: Date[], now: Date): Date | null {
  let best: Date | null = null
  for (const t of times) if (t.getTime() <= now.getTime() && (!best || t.getTime() > best.getTime())) best = t
  return best
}

/** The admin strip's and Store status's lines: what is in effect now, then what is scheduled. */
export function siteModeSummary(m: Maintenance, now: Date): string[] {
  const mode = effectiveSiteMode(m, now)
  const lines: string[] = []
  const h = m.holiday
  if (mode.kind === 'closed') lines.push('Store closed for maintenance')
  else if (mode.kind === 'paused') lines.push('Ordering paused')
  else if (mode.kind === 'holiday' && h) {
    lines.push(h.orders === 'paused'
      ? `${holidayTitle(h)} holiday until ${formatNepalDay(h.endsOn, now)} (orders paused)`
      : `${holidayTitle(h)} holiday until ${formatNepalDay(h.endsOn, now)} (orders taken, sent from ${formatNepalDay(againDay(h), now)})`)
  } else lines.push('Store open')

  if (m.closed || m.ordersPaused) {
    const start = m.startsAt ? nepalInstant(m.startsAt) : null
    const end = m.endsAt ? nepalInstant(m.endsAt) : null
    if (start && start.getTime() > now.getTime()) lines.push(`${m.closed ? 'Store closes' : 'Ordering pauses'} at ${formatNepalTime(start, now)}`)
    if (end && end.getTime() > now.getTime()) lines.push(`${m.closed ? 'Store reopens' : 'Ordering resumes'} at ${formatNepalTime(end, now)}`)
  }
  if (h && now.getTime() < dayStart(h.startsOn).getTime()) {
    lines.push(`${holidayTitle(h)} holiday from ${formatNepalDay(h.startsOn, now)} to ${formatNepalDay(h.endsOn, now)} (${h.orders === 'paused' ? 'orders paused' : 'orders taken'})`)
  }
  return lines
}

// ── Saving ────────────────────────────────────────────────────────────────
const KEYS = ['closed', 'ordersPaused', 'title', 'message', 'backBy', 'startsAt', 'endsAt', 'holiday']
const HOLIDAY_KEYS = ['startsOn', 'endsOn', 'orders', 'title', 'message', 'noticeDays']
const isDay = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && parseLocal(v) !== null
const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

type Checked<T> = { value: T } | { error: string }

function checkHoliday(raw: unknown, now: Date, stored: SiteHoliday | null): Checked<SiteHoliday | null> {
  if (raw === null || raw === undefined) return { value: null }
  if (!isPlainObject(raw)) return { error: 'The holiday is not in the expected form.' }
  const unknown = Object.keys(raw).find(k => !HOLIDAY_KEYS.includes(k))
  if (unknown) return { error: `Unknown holiday setting "${unknown}".` }
  const { startsOn, endsOn, orders, title, message, noticeDays } = raw
  if (!isDay(startsOn) || !isDay(endsOn)) return { error: 'Give the holiday\'s first and last day as dates.' }
  if (endsOn < startsOn) return { error: 'The holiday\'s last day is before its first day.' }
  if (daysBetween(startsOn, endsOn) + 1 > SITE_HOLIDAY_MAX_DAYS) return { error: `A holiday can be at most ${SITE_HOLIDAY_MAX_DAYS} days long.` }
  if (orders !== 'paused' && orders !== 'accepted') return { error: 'Choose whether the holiday pauses orders or takes them.' }
  if (typeof title !== 'string' || !title.trim()) return { error: 'Give the holiday a title, for example Dashain.' }
  if (title.trim().length > HOLIDAY_TITLE_MAX) return { error: `The holiday title can be at most ${HOLIDAY_TITLE_MAX} characters.` }
  if (message !== undefined && typeof message !== 'string') return { error: 'The holiday message must be text.' }
  const text = (message ?? '').trim()
  if (text.length > HOLIDAY_MESSAGE_MAX) return { error: `The holiday message can be at most ${HOLIDAY_MESSAGE_MAX} characters.` }
  let notice = NOTICE_DAYS_DEFAULT
  if (noticeDays !== undefined) {
    if (typeof noticeDays !== 'number' || !Number.isInteger(noticeDays) || noticeDays < 0 || noticeDays > NOTICE_DAYS_MAX) {
      return { error: `Announce the holiday 0 to ${NOTICE_DAYS_MAX} days before.` }
    }
    notice = noticeDays
  }
  if (endsOn < nepalDayOf(now)) {
    // An ended holiday posted back unchanged (the form sends the whole value) is dropped, not refused.
    if (stored && stored.startsOn === startsOn && stored.endsOn === endsOn) return { value: null }
    return { error: 'The holiday has already ended. Choose days that are still ahead.' }
  }
  return { value: { startsOn, endsOn, orders, title: title.trim(), message: text, noticeDays: notice } }
}

/** True when a start-and-end window of maintenance is stored and its end has passed: it closes nothing any more. */
function windowEnded(m: Pick<Maintenance, 'closed' | 'ordersPaused' | 'endsAt'>, now: Date): boolean {
  if (!(m.closed || m.ordersPaused) || !m.endsAt) return false
  const end = nepalInstant(m.endsAt)
  return !!end && end.getTime() <= now.getTime()
}

/**
 * The stored value without a maintenance window that has ended: both switches off, no start, no
 * end. The store is already open then, so this changes nothing a customer sees. The settings form
 * starts from it, so a finished closing is never posted back as if it were a new one.
 */
export function dropEndedWindow(m: Maintenance, now: Date): Maintenance {
  return windowEnded(m, now) ? { ...m, closed: false, ordersPaused: false, startsAt: '', endsAt: '' } : m
}

export const END_PASSED = 'The end time has already passed.'

/**
 * The server's check of a posted MAINTENANCE_JSON. Unknown keys are refused. A key that is not
 * sent keeps what is stored (an old browser tab posting the five old keys cannot wipe the schedule
 * or the holiday); an explicit empty value clears. A stored window that has ended is not carried
 * over that way.
 */
export function validateMaintenance(raw: unknown, now: Date, stored: Maintenance): { value: Maintenance } | { error: string } {
  if (!isPlainObject(raw)) return { error: 'The store status is not in the expected form.' }
  const unknown = Object.keys(raw).find(k => !KEYS.includes(k))
  if (unknown) return { error: `Unknown store status setting "${unknown}".` }
  for (const k of ['closed', 'ordersPaused']) {
    if (raw[k] !== undefined && typeof raw[k] !== 'boolean') return { error: `"${k}" must be true or false.` }
  }
  for (const k of ['title', 'message', 'backBy', 'startsAt', 'endsAt']) {
    if (raw[k] !== undefined && typeof raw[k] !== 'string') return { error: `"${k}" must be text.` }
  }
  const kept = dropEndedWindow(stored, now)
  const title = (raw.title as string | undefined) ?? kept.title
  const message = (raw.message as string | undefined) ?? kept.message
  const closed = (raw.closed as boolean | undefined) ?? kept.closed
  const ordersPaused = (raw.ordersPaused as boolean | undefined) ?? kept.ordersPaused
  if (title.length > TITLE_MAX) return { error: `The title can be at most ${TITLE_MAX} characters.` }
  if (message.length > MESSAGE_MAX) return { error: `The message can be at most ${MESSAGE_MAX} characters.` }
  const times: Record<'backBy' | 'startsAt' | 'endsAt', string> = { backBy: '', startsAt: '', endsAt: '' }
  for (const k of ['backBy', 'startsAt', 'endsAt'] as const) {
    const v = (raw[k] as string | undefined) ?? kept[k]
    if (v === '') continue
    if (!nepalInstant(v)) return { error: `"${k}" is not a date and time.` }
    times[k] = normalizeNepalTime(v)
  }
  if (times.startsAt && times.endsAt && nepalInstant(times.endsAt)!.getTime() <= nepalInstant(times.startsAt)!.getTime()) {
    return { error: 'The end time must be after the start time.' }
  }
  // A closing whose end is not ahead would be saved and never close anything.
  if (windowEnded({ closed, ordersPaused, endsAt: times.endsAt }, now)) return { error: END_PASSED }
  const holiday = checkHoliday('holiday' in raw ? raw.holiday : stored.holiday, now, stored.holiday)
  if ('error' in holiday) return holiday
  return {
    value: {
      closed, ordersPaused, title, message,
      backBy: times.backBy, startsAt: times.startsAt, endsAt: times.endsAt, holiday: holiday.value,
    },
  }
}

/** Off for good: both switches, the schedule and the holiday. The words are kept for next time. */
export function clearMaintenance(m: Maintenance): Maintenance {
  return { ...m, closed: false, ordersPaused: false, startsAt: '', endsAt: '', holiday: null }
}

/** The days seller deadlines skip: the admin's listed holidays plus every day of the site holiday. */
export function workingHolidays(listed: string[], m: Maintenance): string[] {
  const days = new Set(listed)
  const h = m.holiday
  if (h) for (let d = h.startsOn; d <= h.endsOn; d = addDays(d, 1)) days.add(d)
  return [...days].sort()
}

// ── The apps' old object and the order refusal ────────────────────────────
/** store-config's legacy `maintenance` object, from the effective mode. Key order is today's. */
export function legacyMaintenance(m: Maintenance, now: Date): { closed: boolean; ordersPaused: boolean; title: string; message: string; backBy: string | null } {
  const mode = effectiveSiteMode(m, now)
  if (mode.kind === 'holiday') {
    return { closed: false, ordersPaused: mode.ordersBlocked, title: mode.title, message: mode.message, backBy: null }
  }
  const end = mode.kind !== 'open' && m.endsAt ? normalizeNepalTime(m.endsAt) : ''
  return {
    closed:       mode.kind === 'closed',
    ordersPaused: mode.ordersBlocked,
    title:        m.title || MAINTENANCE_FALLBACK_TITLE,
    message:      m.message || (m.closed ? MAINTENANCE_FALLBACK_MESSAGE : ORDERS_PAUSED_FALLBACK_MESSAGE),
    backBy:       end ? `${end}:00+05:45` : m.backBy || null,
  }
}

/** The 503 text of POST /api/orders while orders are blocked. */
export function ordersRefusal(m: Maintenance, mode: SiteMode, now: Date): string {
  if (mode.kind === 'holiday' && m.holiday) {
    const text = m.holiday.message.trim() || ORDERS_PAUSED_FALLBACK_MESSAGE
    return `${text} ${HOLIDAY_CHECKOUT_AGAIN(formatNepalDay(againDay(m.holiday), now))}`
  }
  return m.message.trim() || ORDERS_PAUSED_FALLBACK_MESSAGE
}

/** The checkout page's block while orders are blocked: heading, message and the line under it. */
export const CART_SAVED_NOTE = 'Your cart is saved and will be here when we reopen.'
export const HOLIDAY_CART_SAVED = 'Your cart is saved.'
export function checkoutBlock(m: Maintenance, mode: SiteMode, now: Date): { title: string; message: string; note: string } {
  if (mode.kind === 'holiday' && m.holiday) {
    return {
      title: ORDERS_PAUSED_TITLE, message: mode.message,
      note: `${HOLIDAY_CHECKOUT_AGAIN(formatNepalDay(againDay(m.holiday), now))} ${HOLIDAY_CART_SAVED}`,
    }
  }
  return { title: ORDERS_PAUSED_TITLE, message: m.message.trim() || ORDERS_PAUSED_FALLBACK_MESSAGE, note: CART_SAVED_NOTE }
}

/** The sentence checkout, the confirmation mail and the success page carry for an order placed at `at`
 *  during a holiday that takes orders; null at any other time. */
export function dispatchNoteAt(m: Maintenance, at: Date): string | null {
  const mode = effectiveSiteMode(m, at)
  return mode.dispatchFrom ? mode.strip : null
}

/** store-config's new `mode` object (the apps): the effective mode, with times as ISO +05:45. */
export interface StoreConfigMode {
  kind: SiteModeKind
  ordersBlocked: boolean
  title: string
  message: string
  backBy: string | null
  holiday: { title: string; startsOn: string; endsOn: string; orders: 'paused' | 'accepted'; dispatchFrom: string | null } | null
  strip: string | null
  nextChangeAt: string | null
}
const isoNepal = (local: string) => { const n = normalizeNepalTime(local); return n ? `${n}:00+05:45` : null }
export function storeConfigMode(m: Maintenance, now: Date): StoreConfigMode {
  const mode = effectiveSiteMode(m, now)
  const h = m.holiday && now.getTime() < dayStart(againDay(m.holiday)).getTime() ? m.holiday : null
  return {
    kind: mode.kind, ordersBlocked: mode.ordersBlocked, title: mode.title, message: mode.message,
    backBy: mode.kind === 'closed' || mode.kind === 'paused' ? (m.endsAt && isoNepal(m.endsAt)) || (m.backBy && isoNepal(m.backBy)) || null : null,
    holiday: h ? { title: holidayTitle(h), startsOn: h.startsOn, endsOn: h.endsOn, orders: h.orders, dispatchFrom: mode.dispatchFrom } : null,
    strip: mode.strip,
    nextChangeAt: mode.nextChangeAt ? mode.nextChangeAt.toISOString() : null,
  }
}

/** The day after the holiday is a Saturday: the admin form's warning. */
export function saturdayAfter(m: Maintenance): boolean {
  return !!m.holiday && weekdayOf(againDay(m.holiday)) === 6
}

// ── The bot's rules ───────────────────────────────────────────────────────
/** on/pause act now (the schedule is cleared); off clears everything, so no schedule closes the store again. */
export function maintenanceNext(current: Maintenance, want: 'on' | 'pause' | 'off'): Maintenance {
  if (want === 'off') return clearMaintenance(current)
  return { ...current, closed: want === 'on', ordersPaused: want === 'pause', startsAt: '', endsAt: '' }
}

export function holidayNext(current: Maintenance, want: 'off'): Maintenance {
  void want
  return { ...current, holiday: null }
}

export function statusText(m: Maintenance, now: Date): string {
  return siteModeSummary(m, now).join('\n')
}

/**
 * The product page's delivery estimate during a site holiday that still takes orders: nothing
 * is sent before `dispatchFrom` (the strip under the header carries that day), so "As fast as
 * today" would be wrong. Any other time, and a day that is not later than today, leaves the
 * estimate as it is.
 */
export function holidayEstimate<T extends { sameDay: boolean; primary: string; short: string; note: string }>(
  estimate: T | null, dispatchFrom: string | null | undefined, now: Date,
): T | null {
  if (!estimate || typeof dispatchFrom !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dispatchFrom)) return estimate
  if (dispatchFrom <= nepalDayOf(now)) return estimate
  const day = formatNepalDay(dispatchFrom, now)
  return {
    ...estimate, sameDay: false,
    primary: `Sent from ${day}`,
    short: 'After the holiday',
    note: 'We are on holiday. Orders placed now are sent from that day, and delivery times count from then.',
  }
}
