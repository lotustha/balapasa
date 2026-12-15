// Whether an order's current booking is a Manual one (the Manual tab or a Store Rider), and what
// the admin page's Manual tab starts with. Pure: no imports.
//
// The Manual path (assign-delivery `type: 'MANUAL'`) writes the typed number into both
// pathaoOrderId and pathaoHash, and leaves shippingProvider (the partner chosen at checkout),
// pndOrderId and carrierTrackingId as they were. shippingOption is free text (the partner typed,
// or "Store Rider"), so neither it nor shippingProvider can say "Manual". The partners write:
// Pick & Drop the same id into pathaoOrderId, pndOrderId (and carrierTrackingId, new format);
// Pathao a display id and a different hash; Hello Service carrierTrackingId with its provider.

export interface ManualCheckRow {
  shippingProvider?: string | null
  shippingOption?: string | null
  pathaoOrderId?: string | null
  pathaoHash?: string | null
  pndOrderId?: string | null
  carrierTrackingId?: string | null
}

export function isManualBooking(o: ManualCheckRow): boolean {
  const id = o.pathaoOrderId
  if (!id) return false
  if (o.pathaoHash !== id) return false                             // Pathao: display id and hash differ
  if (id === o.pndOrderId || id === o.carrierTrackingId) return false // Pick & Drop: every column the same
  // Hello Service (new format) does not touch pathaoOrderId: an older Manual number may still sit there.
  if (o.shippingProvider === 'HELLOSERVICE' && o.carrierTrackingId) return false
  // Older Pick & Drop rows (before pndOrderId) hold the parcel id in pathaoOrderId and pathaoHash
  // alone: an option naming a partner is never read as Manual (a Manual one typed as "Pathao" too,
  // which only means the tab starts empty).
  if (/pick|pathao|hello/i.test(o.shippingOption ?? '')) return false
  return true
}

export interface ManualTabFields { trackingNo: string; trackingUrl: string; charge: string; partner: string }

/**
 * What the Manual tab starts with. Over a Manual booking: its own number, link and partner. Over a
 * partner booking (or none): empty, so saving the tab unedited never keeps a Pick & Drop or Pathao
 * parcel id as the Manual number. The charge is the customer's in both cases.
 */
export function manualTabPrefill(o: ManualCheckRow & { trackingUrl?: string | null; shippingOption?: string | null; deliveryCharge?: number | null }): ManualTabFields {
  const charge = o.deliveryCharge ? String(o.deliveryCharge) : ''
  if (!isManualBooking(o)) return { trackingNo: '', trackingUrl: '', charge, partner: '' }
  return { trackingNo: o.pathaoOrderId ?? '', trackingUrl: o.trackingUrl ?? '', charge, partner: o.shippingOption ?? '' }
}
