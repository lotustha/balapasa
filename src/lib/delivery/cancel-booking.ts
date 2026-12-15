// Cancels an order's booking on the partner's side, through the registry. Used by
// cancel-delivery (awaited, warnings shown to staff) and by the order PATCH when an
// order is cancelled (best-effort, warnings logged).
//
// Which partners are asked is the test the old routes used (the shipping provider or the
// option's name), so an order placed for one partner and booked on another by the old
// route is cancelled with both, as before. Partners are asked one after another in
// registry order. A failure never stops the others: it becomes a warning.
//
// `asked` and `cancelled` (added for the re-book): the partners the order is booked with, and those
// that answered "cancelled" with nothing left to do by hand (rebook.ts priorWasCancelled).

import { providers } from './registry'
import { bookedWith, bookingTrackingId, type BookingOrderRow } from './booking-rules'
import type { PriorCancel } from './rebook'

export type CancelOrderRow = Pick<BookingOrderRow,
  'id' | 'orderCode' | 'shippingProvider' | 'shippingOption' | 'carrierTrackingId' | 'pndOrderId' | 'pathaoOrderId' | 'pathaoHash' | 'shopId'>

export async function cancelBookings(order: CancelOrderRow): Promise<PriorCancel> {
  const warnings: string[] = []
  const manualSteps: string[] = []
  const cancelled: string[] = []
  let asked = 0
  for (const p of providers) {
    if (!bookedWith(p.key, order)) continue
    const trackingId = bookingTrackingId(p.key, order)
    if (!trackingId) continue
    asked++
    if (!p.cancel) {
      manualSteps.push(`${p.label}: cancel booking ${trackingId} on the partner's own dashboard`)
      continue
    }
    try {
      const r = await p.cancel({ id: order.id, orderCode: order.orderCode ?? order.id, trackingId, shopId: order.shopId ?? null })
      if (r.manualStep) manualSteps.push(r.manualStep)
      else if (r.ok) cancelled.push(p.label)
    } catch (e) {
      // Same text as the old routes, e.g. "Pathao cancel: Error: Pathao cancel 404: ..."
      warnings.push(`${p.label} cancel: ${String(e)}`)
    }
  }
  return { asked, cancelled, warnings, manualSteps }
}
