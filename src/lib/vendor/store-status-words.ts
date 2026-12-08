// The sentences of the vendor panel's Store status card. Pure and import-free (node --test loads
// it directly): the caller formats days and times in Nepal time and passes them in as text.

export const STORE_STATUS_TITLE = 'Store status'

export interface StatusView {
  mode: 'maintenance' | 'holiday' | null
  adminHold: boolean
  /** The holiday's last day, as text. */
  holidayUntil: string | null
  /** When the vendor's maintenance runs out, as text. */
  maintenanceUntil: string | null
  /** The order cutoff of a holiday ahead has passed: the storefront refuses new orders already. */
  closedBeforeHoliday?: boolean
}

/** The "Now" line. */
export function nowLine(v: StatusView): string {
  if (v.adminHold) return 'Closed by Bala Pasa'
  if (v.mode === 'holiday') return v.holidayUntil ? `On holiday until ${v.holidayUntil}` : 'On holiday'
  if (v.mode === 'maintenance') return v.maintenanceUntil ? `Closed for maintenance until ${v.maintenanceUntil}` : 'Closed for maintenance'
  if (v.closedBeforeHoliday) return NOW_BEFORE_HOLIDAY
  return 'Open'
}

export const NOW_BEFORE_HOLIDAY = 'Not taking new orders before your holiday'

/**
 * Under a holiday that has already stopped the shop's orders: what changing or removing it now
 * costs. `from` and `nextFrom` are days as text.
 */
export function givingUpLine(days: number, from: string, nextFrom: string): string {
  const n = Math.max(1, Math.floor(Number(days) || 0))
  return `Your shop has been closed for this holiday since ${from}. Changing or removing it now ends it today: ${n} ${n === 1 ? 'day counts' : 'days count'} as holiday days, and your next holiday can start on ${nextFrom} at the earliest.`
}

/** The holiday limits, said before saving. */
export function holidayLimits(usedThisYear: number, yearMax: number, cutoffApplies = false): string {
  const used = Math.max(0, Math.floor(Number(usedThisYear) || 0))
  // A selling shop stops taking orders before its holiday, and that moment is what the 7 days are measured to.
  const between = cutoffApplies
    ? '7 days between holidays, counted to the moment your shop stops taking orders for the next one, which is some days before it starts.'
    : '7 days between holidays.'
  return `Up to 30 days. Starts tomorrow at the earliest. ${between} ${used} of ${yearMax} days used this year.`
}

/** Under a holiday that is set and has not begun. */
export function holidayAhead(start: string, end: string): string {
  return `Holiday from ${start} to ${end}.`
}

/** After saving a holiday (Lazada's rule, so it is said). */
export function holidaySaved(start: string): string {
  return `Your shop is hidden from search from ${start}. Website orders placed before then must still be handed over on time.`
}

/** A selling shop stops taking new website orders before its holiday. */
export function cutoffLine(cutoff: string, passed: boolean): string {
  return passed
    ? `New website orders stopped at ${cutoff}, so none is due during your holiday.`
    : `New website orders stop at ${cutoff}, so none is due during your holiday.`
}

/** The shop's website orders in progress. */
export function handOverLine(latest: string | null): string | null {
  return latest ? `You have website orders to hand over by ${latest}.` : null
}

export const MAINTENANCE_LABEL = 'Closed for maintenance'
export const MAINTENANCE_OFF_HINT = 'Customers can still see your shop but cannot order.'

/** Under the maintenance switch while it is on. */
export function maintenanceOnHint(until: string | null): string {
  return until ? `${MAINTENANCE_OFF_HINT} It reopens by itself at ${until}.` : MAINTENANCE_OFF_HINT
}

/** The hours left of the 72 in any 7 days. */
export function maintenanceHours(left: number): string {
  const n = Math.max(0, Math.floor(Number(left) || 0))
  return `Up to 72 hours in any 7 days. ${n} ${n === 1 ? 'hour' : 'hours'} left.`
}

export const HOLIDAY_OWNER_ONLY = 'Only the owner of this seller account can schedule a holiday.'
export const HOLIDAY_REMOVED = 'Holiday removed.'
export const HOLIDAY_ENDED = 'Welcome back. Your shop is open again.'
export const MAINTENANCE_NOW_ON = 'Your shop is closed for maintenance.'
export const MAINTENANCE_NOW_OFF = 'Your shop is open again.'
