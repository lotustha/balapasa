// What the admin order page says about a booking: Hello Service's charge against the quote, and
// the courier's cash amount against the order's. Pure: no imports.

/**
 * The charge Hello Service returned at booking against the quote. A difference is a whole
 * rupee or more; either figure missing means nothing to compare.
 */
export function chargeDifference(returned: number | null, quoted: number | null): { differs: boolean; text: string | null } {
  if (returned === null || quoted === null) return { differs: false, text: null }
  const diff = returned - quoted
  if (Math.abs(diff) < 1) return { differs: false, text: null }
  const by = Math.round(Math.abs(diff))
  return {
    differs: true,
    text: `Hello Service charged Rs ${Math.round(returned)}; the quote was Rs ${Math.round(quoted)} (Rs ${by} ${diff > 0 ? 'more' : 'less'})`,
  }
}

// The courier cash line under "Customer pays for delivery". The caller works out `state` with
// codMatch and `expected` with codToCollect(order, order.total), and passes the panel's money
// formatter, so this file stays import-free.

export type CourierCodAction = 'recheck' | 'rebook' | 'check'

export interface CourierCodView {
  tone: 'red' | 'green' | 'grey'
  text: string
  hint: string | null
  actions: CourierCodAction[]
  checked: string | null
}

const NEPAL = 'Asia/Kathmandu'

/** Only Pick & Drop tells us the cash amount it will collect (the same rule as readCarrierCod). */
export function courierReportsCod(shippingProvider: string | null | undefined): boolean {
  return shippingProvider === 'PICKNDROP'
}

/** "checked 14:32" in Nepal time; "checked 12 Dec 14:32" when it was not today there. */
export function checkedLabel(at: string | Date | null | undefined, now: Date = new Date()): string | null {
  if (!at) return null
  const d = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(d.getTime())) return null
  const day = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: NEPAL })
  const time = d.toLocaleTimeString('en-GB', { timeZone: NEPAL, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  if (day(d) === day(now)) return `checked ${time}`
  return `checked ${d.toLocaleDateString('en-GB', { timeZone: NEPAL, day: 'numeric', month: 'short' })} ${time}`
}

/**
 * What the line says. Null for not_needed (prepaid, or no parcel yet). A mismatch says that the
 * courier still collects its own amount, which is changed in the courier's dashboard or by
 * cancelling and re-booking; a delivered or cancelled order (`finished`) is not offered the cancel.
 */
export function courierCodLine(
  c: { state: string; carrierCod: number | null | undefined; expected: number; canReport: boolean; checkedAt: string | Date | null | undefined; finished?: boolean },
  money: (n: number) => string,
  now: Date = new Date(),
): CourierCodView | null {
  const checked = checkedLabel(c.checkedAt, now)
  if (c.state === 'mismatch' && c.carrierCod !== null && c.carrierCod !== undefined) {
    return {
      tone: 'red',
      text: `Courier collects ${money(c.carrierCod)} · order says ${money(c.expected)}`,
      hint: "Change the amount in the courier's dashboard, then press Re-check.",
      actions: c.finished ? ['recheck'] : ['recheck', 'rebook'],
      checked,
    }
  }
  if (c.state === 'match') {
    return { tone: 'green', text: `Courier amount matches (${money(c.expected)})`, hint: null, actions: [], checked }
  }
  if (c.state === 'unknown') {
    return c.canReport
      ? { tone: 'grey', text: 'Courier amount not checked', hint: null, actions: ['check'], checked: null }
      : { tone: 'grey', text: 'This courier does not report the cash amount', hint: null, actions: [], checked: null }
  }
  return null
}

/** The note after a Re-check or Check that brought back no amount; null when one came back. */
export function recheckNote(state: string, canReport: boolean): string | null {
  if (state !== 'unknown') return null
  return canReport ? 'The courier did not answer. Try again later.' : 'This courier does not report the cash amount'
}
