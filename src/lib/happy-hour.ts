// Happy hour: a daily window (Nepal time) in which Bala Pasa's own products get a percentage
// off. It adds no pricing of its own: when the window opens, an eligible product is given an
// ordinary scheduled sale price ending when the window closes, which checkout, the store pages
// and the app already honour. Off until an admin switches it on. Pure: no imports.

export interface HappyHour {
  enabled: boolean
  start: string        // "HH:MM", Nepal time
  end: string          // "HH:MM"; earlier than start = runs past midnight
  percent: number      // 1..50
  days: number[]       // 0 = Sunday … 6 = Saturday, the day the window starts
  categoryIds: string[] // empty = every category
}

export const HAPPY_HOUR_KEY = 'HAPPY_HOUR_JSON'
export const HAPPY_HOUR_DEFAULTS: HappyHour = {
  enabled: false, start: '18:00', end: '20:00', percent: 10, days: [0, 1, 2, 3, 4, 5, 6], categoryIds: [],
}

const NPT_OFFSET_MIN = 5 * 60 + 45
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/

export function parseHappyHour(raw: string | null | undefined): HappyHour {
  let j: Record<string, unknown> = {}
  try { j = raw ? JSON.parse(raw) : {} } catch { j = {} }
  if (!j || typeof j !== 'object') j = {}
  const d = HAPPY_HOUR_DEFAULTS
  const pct = Math.round(Number(j.percent))
  const days = Array.isArray(j.days) ? j.days.filter((x): x is number => Number.isInteger(x) && x >= 0 && x <= 6) : d.days
  return {
    enabled: j.enabled === true,
    start: typeof j.start === 'string' && HHMM.test(j.start) ? j.start : d.start,
    end: typeof j.end === 'string' && HHMM.test(j.end) ? j.end : d.end,
    percent: Number.isFinite(pct) ? Math.min(50, Math.max(1, pct)) : d.percent,
    days: [...new Set(days)].sort(),
    categoryIds: Array.isArray(j.categoryIds) ? j.categoryIds.filter((x): x is string => typeof x === 'string' && x.length > 0) : [],
  }
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

/** The window `now` is inside, as UTC instants, or null. Today's window and one carried over from yesterday both count. */
export function happyHourWindow(cfg: HappyHour, now: Date): { start: Date; end: Date } | null {
  if (!cfg.enabled || cfg.start === cfg.end) return null
  const s = minutesOf(cfg.start)
  let e = minutesOf(cfg.end)
  if (e <= s) e += 24 * 60
  // Nepal's calendar day of `now`, as the UTC instant of its midnight.
  const nptMs = now.getTime() + NPT_OFFSET_MIN * 60_000
  const nptMidnight = Math.floor(nptMs / 86_400_000) * 86_400_000 - NPT_OFFSET_MIN * 60_000
  for (const dayBack of [0, 1]) {
    const midnight = nptMidnight - dayBack * 86_400_000
    const weekday = new Date(midnight + NPT_OFFSET_MIN * 60_000).getUTCDay()
    if (!cfg.days.includes(weekday)) continue
    const start = midnight + s * 60_000
    const end = midnight + e * 60_000
    if (now.getTime() >= start && now.getTime() < end) return { start: new Date(start), end: new Date(end) }
  }
  return null
}

/** The happy-hour price: percent off, in whole rupees (rounded down), never below 1. */
export function happyHourPrice(price: number, percent: number): number {
  return Math.max(1, Math.floor(price * (100 - percent) / 100))
}
