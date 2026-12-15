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

// The courier cash line under "Customer pays for delivery", worked out from the order alone.
// The expected cash and the match rule are passed in (`rules`: codToCollect from booking-rules,
// codMatch from cod-match, the panel's money formatter), so this file stays import-free and the
// panel and the tests use the one same source for both.

export type CourierCodAction = 'recheck' | 'rebook' | 'check'

export interface CourierCodView {
  tone: 'red' | 'green' | 'grey' | 'amber'
  text: string
  hint: string | null
  actions: CourierCodAction[]
  checked: string | null
}

export interface CodViewOrder {
  paymentMethod: string
  total: number
  advancePaid: number | null
  carrierCod?: number | null
  carrierCodCheckedAt?: string | Date | null
  carrierTrackingId?: string | null
  pathaoOrderId?: string | null
  pndOrderId?: string | null
  trackingUrl?: string | null
}

export interface CodViewRules {
  codToCollect: (o: { paymentMethod: string; advancePaid: number | null }, total: number) => number
  codMatch: (o: CodViewOrder, expected: number, carrierCod: number | null | undefined) => string
  money: (n: number) => string
}

const NEPAL = 'Asia/Kathmandu'

/**
 * Only the Pick & Drop parcel the order is booked with now tells us the cash amount it will
 * collect: cod-match's currentPndParcelId, written out here so this file stays import-free (the
 * tests hold the two to the same cases). The provider, a parcel id (carrierTrackingId before
 * pndOrderId), and pathaoOrderId still equal to it: a Manual or old Pathao booking overwrites
 * pathaoOrderId, and the old parcel is then not the one delivering.
 */
export function courierReportsCod(order: { shippingProvider?: string | null; carrierTrackingId?: string | null; pndOrderId?: string | null; pathaoOrderId?: string | null }): boolean {
  if (order.shippingProvider !== 'PICKNDROP') return false
  const id = order.carrierTrackingId || order.pndOrderId
  return !!id && order.pathaoOrderId === id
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
 * What the line says for this order. Null for not_needed (prepaid, or no parcel yet).
 * - match: green. mismatch: red, Re-check and Cancel and re-book.
 * - unknown after a Change in this visit (`changedThisVisit`): amber, the parcel still carries
 *   the old amount; Cancel and re-book, and Re-check where the courier reports the amount.
 * - unknown otherwise: "not checked" with Check, or, for a courier that cannot report, what it
 *   must collect with Cancel and re-book.
 * A delivered or cancelled order (`finished`) is never offered the cancel.
 */
export function courierCodView(
  order: CodViewOrder,
  opts: { canReport: boolean; changedThisVisit: boolean; finished: boolean },
  rules: CodViewRules,
  now: Date = new Date(),
): CourierCodView | null {
  const expected = rules.codToCollect(order, order.total)
  const state = rules.codMatch(order, expected, order.carrierCod)
  const { money } = rules
  const rebook: CourierCodAction[] = opts.finished ? [] : ['rebook']
  const checked = checkedLabel(order.carrierCodCheckedAt, now)
  const amount = order.carrierCod
  if (state === 'match' && typeof amount === 'number' && Number.isFinite(amount)) {
    return { tone: 'green', text: `Courier amount matches (${money(expected)})`, hint: null, actions: [], checked }
  }
  if (state === 'mismatch' && typeof amount === 'number' && Number.isFinite(amount)) {
    return {
      tone: 'red',
      text: `Courier collects ${money(amount)} · order says ${money(expected)}`,
      hint: "Change the amount in the courier's dashboard, then press Re-check.",
      actions: ['recheck', ...rebook],
      checked,
    }
  }
  if (state === 'not_needed') return null
  // unknown, or a match/mismatch that came without an amount: the amount is not known
  if (opts.changedThisVisit) {
    return {
      tone: 'amber',
      text: `The parcel was booked with the old amount. Change it to ${money(expected)} in the courier's dashboard, or cancel and re-book.`,
      hint: null,
      actions: opts.canReport ? ['recheck', ...rebook] : rebook,
      checked: null,
    }
  }
  return opts.canReport
    ? { tone: 'grey', text: 'Courier amount not checked', hint: null, actions: ['check'], checked: null }
    : { tone: 'grey', text: `This courier does not report the cash amount. Make sure it collects ${money(expected)}.`, hint: null, actions: rebook, checked: null }
}

/**
 * The plain words for the server's refusal of a customer charge (assign-delivery's customerCharge
 * or delivery-charge's deliveryCharge); null when the message is not about the charge.
 */
export function plainChargeError(message: unknown): string | null {
  if (message === 'A reason is required') return 'A reason is required'
  if (message === 'customerCharge must be a number of 0 or more' || message === 'deliveryCharge must be a number of 0 or more') {
    return 'Enter what the customer pays (0 for free delivery)'
  }
  return null
}

/** The note after a Re-check or Check that brought back no amount; null when one came back. */
export function recheckNote(state: string, canReport: boolean): string | null {
  if (state !== 'unknown') return null
  return canReport ? 'The courier did not answer. Try again later.' : 'This courier does not report the cash amount'
}
