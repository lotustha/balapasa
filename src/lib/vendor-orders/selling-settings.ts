// The selling settings: names, defaults, parsing what is stored, and validating what the admin sends.
// Import-free: the tests run it directly. Numbers are whole rupees, hours, days or basis points.

export const SELLING_DEFAULTS = {
  commissionBps: 500,
  floorRs: 500,
  warnRs: 1500,
  acceptHours: 24,
  handoverDays: 3,
  manualCloseDays: 15,
  courierSilentDays: 10,
  deliveryMaxRs: 500,
  topupMinRs: 1000,
}

export type SellingSettings = typeof SELLING_DEFAULTS
type NumberField = keyof SellingSettings

export const SELLING_KEYS: Record<NumberField, string> = {
  commissionBps: 'VENDOR_COMMISSION_BPS',
  floorRs: 'VENDOR_CREDIT_FLOOR',
  warnRs: 'VENDOR_CREDIT_WARN',
  acceptHours: 'VENDOR_ACCEPT_HOURS',
  handoverDays: 'VENDOR_HANDOVER_DAYS',
  manualCloseDays: 'VENDOR_MANUAL_CLOSE_DAYS',
  courierSilentDays: 'VENDOR_COURIER_SILENT_DAYS',
  deliveryMaxRs: 'VENDOR_DELIVERY_MAX',
  topupMinRs: 'VENDOR_TOPUP_MIN',
}

export const SELLING_TEXT_KEYS = {
  topupText: 'VENDOR_TOPUP_TEXT',
  topupQr: 'VENDOR_TOPUP_QR',
  courierHelp: 'VENDOR_COURIER_HELP',
  courierList: 'VENDOR_COURIER_LIST',
  holidays: 'VENDOR_HOLIDAYS',
} as const
type TextField = keyof typeof SELLING_TEXT_KEYS

/** The settings whose change a seller is told of: the default rate and the credit floor. */
export const NOTICE_KEYS: string[] = [SELLING_KEYS.commissionBps, SELLING_KEYS.floorRs]

/** The two switches stay with the generic settings route (admin only, validated there). */
const LIVE_SWITCHES = new Set(['VENDOR_LISTINGS_LIVE', 'VENDOR_CHECKOUT_LIVE'])

const RANGES: Record<NumberField, [number, number]> = {
  commissionBps: [0, 5000],
  floorRs: [0, 100000],
  warnRs: [0, 1000000],
  acceptHours: [1, 72],
  handoverDays: [1, 14],
  manualCloseDays: [3, 60],
  courierSilentDays: [3, 60],
  deliveryMaxRs: [0, 2000],
  topupMinRs: [100, 100000],
}

const LABELS: Record<NumberField, string> = {
  commissionBps: 'The commission rate',
  floorRs: 'The credit floor',
  warnRs: 'The low-credit warning level',
  acceptHours: 'The accept window',
  handoverDays: 'The hand-over days',
  manualCloseDays: 'The close days for hand-entered parcels',
  courierSilentDays: 'The courier silent days',
  deliveryMaxRs: 'The delivery charge maximum',
  topupMinRs: 'The minimum top-up',
}

const TEXT_MAX = 2000
const COURIER_MAX = 30
const HOLIDAY_MAX = 60
const RESERVED_COURIER_KEYS = new Set(['PICKNDROP', 'PATHAO', 'MANUAL', 'OTHER'])

/** A whole number from a stored or sent value, or null. '' and '  ' are not numbers. */
function wholeNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isSafeInteger(raw) ? raw : null
  if (typeof raw !== 'string') return null
  const t = raw.trim()
  if (!/^-?\d+$/.test(t)) return null
  const n = Number(t)
  return Number.isSafeInteger(n) ? n : null
}

/** A missing or unparsable value is its default; so is one outside its range. Never throws. */
export function parseSellingSettings(rows: Record<string, string | undefined>): SellingSettings {
  const out = { ...SELLING_DEFAULTS }
  for (const field of Object.keys(SELLING_KEYS) as NumberField[]) {
    const n = wholeNumber(rows[SELLING_KEYS[field]])
    const [lo, hi] = RANGES[field]
    if (n != null && n >= lo && n <= hi) out[field] = n
  }
  return out
}

export interface SellingTexts {
  topupText: string
  topupQr: string | null
  courierHelp: string
  couriers: { key: string; name: string; trackUrl: string | null }[]
  holidays: string[]
}

function parseJsonList(raw: string | undefined): unknown[] {
  if (!raw) return []
  try {
    const v: unknown = JSON.parse(raw)
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

/** Unparsable JSON is an empty list, and a malformed entry is left out. Never throws. */
export function parseSellingTexts(rows: Record<string, string | undefined>): SellingTexts {
  const couriers: SellingTexts['couriers'] = []
  for (const e of parseJsonList(rows[SELLING_TEXT_KEYS.courierList])) {
    if (!e || typeof e !== 'object') continue
    const { key, name, trackUrl } = e as Record<string, unknown>
    if (typeof key !== 'string' || typeof name !== 'string' || !key || !name) continue
    couriers.push({ key, name, trackUrl: typeof trackUrl === 'string' && validTrackUrl(trackUrl) && trackUrl ? trackUrl : null })
  }
  const holidays = parseJsonList(rows[SELLING_TEXT_KEYS.holidays]).filter((d): d is string => typeof d === 'string' && validDate(d))
  const qr = rows[SELLING_TEXT_KEYS.topupQr]
  return {
    topupText: rows[SELLING_TEXT_KEYS.topupText] ?? '',
    topupQr: qr && validQr(qr) ? qr : null,
    courierHelp: rows[SELLING_TEXT_KEYS.courierHelp] ?? '',
    couriers,
    holidays,
  }
}

function validDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

function validQr(s: string): boolean {
  if (/\s/.test(s)) return false
  if (s.startsWith('/uploads/')) return s.length > '/uploads/'.length && !s.includes('..')
  if (!s.startsWith('https://')) return false
  try {
    const u = new URL(s)
    return u.protocol === 'https:' && u.hostname.length > 0
  } catch {
    return false
  }
}

/** Empty, or an https:// pattern holding {tracking} exactly once. */
function validTrackUrl(s: string): boolean {
  if (s === '') return true
  if (!s.startsWith('https://') || /\s/.test(s)) return false
  return s.split('{tracking}').length === 2
}

function validateCouriers(raw: unknown): string | { error: string } {
  let list: unknown = raw
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw) } catch { return { error: 'The courier list is not a list.' } }
  }
  if (!Array.isArray(list)) return { error: 'The courier list is not a list.' }
  if (list.length > COURIER_MAX) return { error: `List at most ${COURIER_MAX} couriers.` }
  const seen = new Set<string>()
  const out: { key: string; name: string; trackUrl: string }[] = []
  for (const e of list) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return { error: 'Each courier needs a key, a name and a tracking pattern.' }
    const { key, name, trackUrl = '' } = e as Record<string, unknown>
    if (typeof key !== 'string' || !/^[A-Z0-9]{2,20}$/.test(key)) return { error: 'A courier key is 2 to 20 capital letters and digits.' }
    if (RESERVED_COURIER_KEYS.has(key)) return { error: `${key} is reserved. Choose another key.` }
    if (seen.has(key)) return { error: `The key ${key} is listed twice.` }
    seen.add(key)
    if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 40) return { error: 'A courier name is 1 to 40 characters.' }
    if (typeof trackUrl !== 'string' || !validTrackUrl(trackUrl.trim())) {
      return { error: 'A tracking pattern is empty, or starts with https:// and holds {tracking} once.' }
    }
    out.push({ key, name: name.trim(), trackUrl: trackUrl.trim() })
  }
  return JSON.stringify(out)
}

function validateHolidays(raw: unknown): string | { error: string } {
  let list: unknown = raw
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw) } catch { return { error: 'The holidays are not a list.' } }
  }
  if (!Array.isArray(list)) return { error: 'The holidays are not a list.' }
  if (list.length > HOLIDAY_MAX) return { error: `List at most ${HOLIDAY_MAX} holidays.` }
  for (const d of list) {
    if (typeof d !== 'string' || !validDate(d)) return { error: 'Each holiday is a date written YYYY-MM-DD.' }
  }
  return JSON.stringify([...new Set(list as string[])].sort())
}

/**
 * The admin's patch, by field name (commissionBps, floorRs, topupText, courierList, ...), checked key
 * by key; the answer is keyed by setting name, every value a string ready to store. A warn level is
 * compared with the floor in the same patch or, when only one of the two is sent, with `current`
 * (the values in force; the defaults when not given). Any unknown key refuses the whole patch.
 */
export function validateSellingPatch(raw: unknown, current: SellingSettings = SELLING_DEFAULTS): { values: Record<string, string> } | { error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'Nothing to save.' }
  const body = raw as Record<string, unknown>
  const fields = Object.keys(body)
  if (fields.length === 0) return { error: 'Nothing to save.' }
  const values: Record<string, string> = {}
  const numbers: Partial<SellingSettings> = {}
  for (const field of fields) {
    const v = body[field]
    if (Object.prototype.hasOwnProperty.call(SELLING_KEYS, field)) {
      const f = field as NumberField
      const [lo, hi] = RANGES[f]
      const n = wholeNumber(v)
      if (n == null || n < lo || n > hi) return { error: `${LABELS[f]} must be a whole number from ${lo} to ${hi}.` }
      numbers[f] = n
      values[SELLING_KEYS[f]] = String(n)
      continue
    }
    if (!Object.prototype.hasOwnProperty.call(SELLING_TEXT_KEYS, field)) return { error: `Unknown setting: ${field}` }
    const t = field as TextField
    const key = SELLING_TEXT_KEYS[t]
    if (t === 'topupText' || t === 'courierHelp') {
      if (typeof v !== 'string') return { error: 'Write the text as plain text.' }
      if (v.length > TEXT_MAX) return { error: `Keep the text to ${TEXT_MAX.toLocaleString('en-US')} characters.` }
      values[key] = v
    } else if (t === 'topupQr') {
      if (typeof v !== 'string') return { error: 'The QR picture is an address.' }
      const s = v.trim()
      if (s !== '' && !validQr(s)) return { error: 'The QR picture must be an https:// address or an uploaded picture.' }
      values[key] = s
    } else if (t === 'courierList') {
      const r = validateCouriers(v)
      if (typeof r !== 'string') return r
      values[key] = r
    } else {
      const r = validateHolidays(v)
      if (typeof r !== 'string') return r
      values[key] = r
    }
  }
  if (numbers.floorRs != null || numbers.warnRs != null) {
    const floor = numbers.floorRs ?? current.floorRs
    const warn = numbers.warnRs ?? current.warnRs
    if (warn < floor) return { error: 'The low-credit warning level must be at least the credit floor.' }
  }
  return { values }
}

/** The admin's pattern with the number filled in; null for OTHER, an unknown key or no pattern. */
export function trackingLink(couriers: SellingTexts['couriers'], carrierKey: string | null, trackingId: string): string | null {
  if (!carrierKey || carrierKey === 'OTHER') return null
  const c = couriers.find(x => x.key === carrierKey)
  if (!c || !c.trackUrl || !validTrackUrl(c.trackUrl)) return null
  return c.trackUrl.replace('{tracking}', encodeURIComponent(trackingId))
}

/** The generic settings route's rule: every VENDOR_ key but the two live switches, whatever its case. */
export function isRefusedSettingKey(key: string): boolean {
  if (LIVE_SWITCHES.has(key)) return false
  return key.trim().toUpperCase().startsWith('VENDOR_')
}
