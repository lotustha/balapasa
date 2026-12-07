// What the admin order page says about a Hello Service booking. Pure: no imports.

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

/**
 * The warning shown beside the customer's delivery charge field. Changing the charge on a COD
 * (or partial COD) order that a partner already holds changes our total, but the partner still
 * collects the cash figure sent at booking. Null when there is nothing to warn about.
 */
export function codChargeChangeWarning(
  order: {
    paymentMethod: string
    deliveryCharge: number
    carrierTrackingId?: string | null
    pathaoOrderId?: string | null
    trackingUrl?: string | null
  },
  newCharge: number | null,
): string | null {
  if (newCharge === null || !Number.isFinite(newCharge) || newCharge === order.deliveryCharge) return null
  if (order.paymentMethod !== 'COD' && order.paymentMethod !== 'PARTIAL_COD') return null
  if (!(order.carrierTrackingId || order.pathaoOrderId || order.trackingUrl)) return null
  return 'This order is already booked with a delivery partner. The partner will still collect the cash amount sent at booking, so cancel the parcel and re-book it for the new amount to be collected.'
}
