// The tick's rules (tick.ts runs them): when to mail a vendor about its credit, when the daily
// reconciliation is due, and whether the tick's stamp shows that the job is running. Import-free.

/** The tick's stamp in app_settings: an ISO time, written only by runTick. */
export const TICK_KEY = 'VENDOR_TICK_AT'
/** The Nepal day (YYYY-MM-DD) of the last daily reconciliation, written only by runTick. */
export const RECONCILE_KEY = 'VENDOR_RECONCILED_DAY'
/** Checkout is live only while the stamp is at most this old. */
export const TICK_FRESH_MINUTES = 60
/** The admin may turn checkout on only while the stamp is at most this old. */
export const TICK_SWITCH_MINUTES = 30
/** The settings route's 409 when the admin turns checkout on with a stale stamp. */
export const TICK_STALE_TEXT = 'The deadline job has not run in the last 30 minutes. Add its cron line first (see the deployment note).'

const MINUTE_MS = 60_000
const NEPAL_OFFSET_MS = (5 * 60 + 45) * MINUTE_MS
/** A stamp this far ahead of the clock is a wrong clock, not a running job. */
const FUTURE_SLACK_MS = 5 * MINUTE_MS
const RECONCILE_HOUR = 2

/**
 * What the tick does about one vendor's credit, or null.
 * - 'stop-notice': available credit is at or under the floor and the "stopped taking orders"
 *   notice has not been sent for this fall. The tick sends it and marks both notices sent, so a
 *   vendor that falls straight to the floor does not also get the low-credit mail.
 * - 'warn': under the warn level, above the floor, never warned for this fall.
 * - 'rearm': back at or above the warn level with a notice marked: both marks are cleared.
 * The stop mark alone is cleared by the tick once credit is above the floor again (no mail).
 */
export function warnDecision(
  a: { availablePaisa: number; lowWarnedAt: Date | null; stopNoticedAt?: Date | null },
  s: { floorPaisa: number; warnPaisa: number },
): 'warn' | 'stop-notice' | 'rearm' | null {
  const stopNoticed = a.stopNoticedAt != null
  if (a.availablePaisa <= s.floorPaisa) return stopNoticed ? null : 'stop-notice'
  if (a.availablePaisa < s.warnPaisa) return a.lowWarnedAt ? null : 'warn'
  return a.lowWarnedAt || stopNoticed ? 'rearm' : null
}

function nepalParts(now: Date): { day: string; hour: number } {
  const n = new Date(now.getTime() + NEPAL_OFFSET_MS)
  return { day: n.toISOString().slice(0, 10), hour: n.getUTCHours() }
}

/** The daily part (reconcile, the admin's mail): once per Nepal day, from two in the morning. */
export function reconcileDue(lastRunDay: string | null, now: Date): boolean {
  const { day, hour } = nepalParts(now)
  if (hour < RECONCILE_HOUR) return false
  return lastRunDay !== day
}

function stampTime(stamp: string | undefined | null): number | null {
  if (typeof stamp !== 'string') return null
  const t = stamp.trim()
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(t)) return null
  const ms = Date.parse(t)
  return Number.isFinite(ms) ? ms : null
}

/** False for a missing, unparsable, older (or far future) stamp. */
export function tickFresh(stamp: string | undefined | null, now: Date, minutes: number): boolean {
  const t = stampTime(stamp)
  if (t === null) return false
  const age = now.getTime() - t
  return age >= -FUTURE_SLACK_MS && age <= minutes * MINUTE_MS
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'} ago`

/** 'never', 'less than a minute ago', '4 minutes ago', '3 hours ago', '2 days ago'. */
export function tickAge(stamp: string | undefined | null, now: Date): string {
  const t = stampTime(stamp)
  if (t === null) return 'never'
  const minutes = Math.floor(Math.max(0, now.getTime() - t) / MINUTE_MS)
  if (minutes < 1) return 'less than a minute ago'
  if (minutes < 60) return plural(minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return plural(hours, 'hour')
  return plural(Math.floor(hours / 24), 'day')
}
