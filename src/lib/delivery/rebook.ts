// A re-book cancels the order's booking with the partner first, then books the new parcel. Once
// the old parcel really is cancelled, the order is written exactly as Cancel delivery writes it
// (no booking, back to PENDING), so a new booking that then fails leaves the order cleanly
// unbooked: no column keeps pointing at the cancelled parcel for the delivery cron to poll, and no
// courier cash amount is left for it. A booking that succeeds writes over the unbooked state.
// Pure: no imports, so node --test can load it. The I/O is handed in.

export const DELIVERY_CANCELLED_NOTE = '[Delivery cancelled]'

/** What Cancel delivery writes on an order, and a re-book once its old parcel is cancelled. */
export interface UnbookedWrite {
  pathaoOrderId:       null
  pndOrderId:          null
  pathaoHash:          null
  carrierTrackingId:   null
  carrierCharge:       null
  trackingUrl:         null
  carrierCod:          null
  carrierCodCheckedAt: null
  shippingOption:      null
  status:              'PENDING'
  notes:               string
}

/**
 * The booking columns cleared, the status back to PENDING, and "[Delivery cancelled]" added to the
 * notes. The customer's delivery charge, total and cash to collect are not touched (spec section
 * 8), nor is shippingProvider (the partner the customer chose at checkout).
 */
export function unbookedWrite(notes: string | null | undefined): UnbookedWrite {
  return {
    pathaoOrderId:       null,
    pndOrderId:          null,
    pathaoHash:          null,
    carrierTrackingId:   null,
    carrierCharge:       null,
    trackingUrl:         null,
    // The old parcel's cash amount goes with the parcel.
    carrierCod:          null,
    carrierCodCheckedAt: null,
    shippingOption:      null,
    status:              'PENDING',
    notes: notes ? `${notes}\n${DELIVERY_CANCELLED_NOTE}`.trim() : DELIVERY_CANCELLED_NOTE,
  }
}

/**
 * What asking the partners to cancel came to. `asked`: the partners the order is booked with (each
 * with a tracking id). `cancelled`: those that said the parcel is cancelled, with nothing left to do
 * by hand. A partner whose cancel threw, answered "not cancelled", or only asked staff to cancel by
 * hand (Hello Service posts a comment) is asked but not cancelled.
 */
export interface PriorCancel { asked: number; cancelled: string[]; warnings: string[]; manualSteps: string[] }

/** Nothing was booked, so nothing was cancelled. */
export const NOTHING_TO_CANCEL: PriorCancel = { asked: 0, cancelled: [], warnings: [], manualSteps: [] }

/**
 * Whether the order's old parcel is really gone: there was one, and every partner it was booked
 * with cancelled it. A cancel that failed (or is left to staff) keeps the booking on the order, since
 * that parcel is still live.
 */
export function priorWasCancelled(p: PriorCancel): boolean {
  return p.asked > 0 && p.cancelled.length === p.asked && p.warnings.length === 0 && p.manualSteps.length === 0
}

/** What staff read when the old parcel was cancelled and the new booking then failed. */
export function rebookFailedMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e)
  const reason = raw.trim().replace(/[.\s]+$/, '') || 'no reason given'
  return `The old parcel was cancelled. The new booking failed: ${reason}. Book again.`
}

export type RebookOutcome<O, R> =
  | { ok: true; booked: R; row: O; unbooked: boolean; prior: PriorCancel }
  | { ok: false; error: string; row: O; prior: PriorCancel }

/**
 * Cancel, then book. `cancel` asks the partners. When the old parcel really is cancelled,
 * `writeUnbooked` writes the unbooked state at once (it returns the fresh row; a failure there is
 * handed to `onUnbookError` and the booking goes on with the row it had). `book` books the new
 * parcel with the row (so its write keeps the "[Delivery cancelled]" note). When `book` throws:
 * after a real cancel the answer is `ok: false` with the message for staff (the order is left
 * unbooked); with nothing cancelled the error is thrown on, as before.
 */
export async function cancelThenBook<O, R>(row: O, steps: {
  cancel: () => Promise<PriorCancel>
  writeUnbooked: (row: O) => Promise<O>
  book: (row: O) => Promise<R>
  onUnbookError?: (e: unknown) => void
}): Promise<RebookOutcome<O, R>> {
  const prior = await steps.cancel()
  const cancelled = priorWasCancelled(prior)
  let current = row
  let unbooked = false
  if (cancelled) {
    try {
      current = await steps.writeUnbooked(row)
      unbooked = true
    } catch (e) {
      steps.onUnbookError?.(e)
    }
  }
  let booked: R
  try {
    booked = await steps.book(current)
  } catch (e) {
    if (!cancelled) throw e
    return { ok: false, error: rebookFailedMessage(e), row: current, prior }
  }
  return { ok: true, booked, row: current, unbooked, prior }
}
