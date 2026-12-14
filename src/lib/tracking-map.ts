// Carrier status string -> our 0..4 internal stage (-1 = failed / cancelled / returned).
// Pure: no imports. Order matters: failed/cancel/return, then out for delivery, then delivered,
// so "delivery_failed" and "out_for_delivery" are never read as Delivered.
export const STAGE = {
  PLACED:     0,
  CONFIRMED:  1,
  PROCESSING: 2,
  SHIPPED:    3,
  DELIVERED:  4,
} as const

function isFailed(s: string): boolean {
  return s.includes('fail') || s.includes('cancel') || s.includes('return')
}
function isOutForDelivery(s: string): boolean {
  return s.includes('out for delivery') || s.includes('out_for_delivery') || s.includes('out-for-delivery')
}

export function mapPathaoStatus(raw: string): number {
  const s = raw.toLowerCase()
  if (isFailed(s))                                return -1
  if (isOutForDelivery(s))                        return STAGE.SHIPPED
  if (s.includes('deliver'))                      return STAGE.DELIVERED
  if (s.includes('transit'))                      return STAGE.SHIPPED
  if (s.includes('pickup') && (s.includes('done') || s.includes('completed') || s.includes('picked'))) return STAGE.PROCESSING
  return STAGE.CONFIRMED
}

// ── Pick & Drop, polled (get_order_details) ───────────────────────────────────
//
// The re-check cron asks Pick & Drop's get_order_details, which answers in another vocabulary
// than the webhook: `data.status` and `data.status_logs[].status` are dashboard words ("Open" in
// the saved doc, docs/reference/pickndrop-api/get-order-details-*.md; the others as seen on the
// live account's dashboard). An exact-match table, never substrings: "Delivered to Vendor" and
// "Sent for Delivery" both contain "deliver" and neither is a delivery to the customer.
// Each word mirrors the nearest status of the webhook's table (PND_STATUS_MAP) so a push and a
// poll for the same parcel agree. A word not listed answers null: the caller logs it and changes
// nothing.

export type PndPolledStage = 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | null

export interface PndPolledMapped {
  /** The order status to move to (forward-only), or null to leave the order alone. */
  stage: PndPolledStage
  /** True: staff should look at this (an exception the order status cannot say). */
  flag:  boolean
  label: string
}

export const PND_POLLED_STATUS: Record<string, Omit<PndPolledMapped, 'label'>> = {
  'open':                              { stage: null,        flag: false },  // created, not yet with them (waiting_for_drop_off)
  'received':                          { stage: 'SHIPPED',   flag: false },  // parcel received from us (package_pickup_success)
  'picked':                            { stage: 'SHIPPED',   flag: false },  // picked up from us: the live dashboard's word (seen 2026-12-10)
  'processing in branch':              { stage: 'SHIPPED',   flag: false },  // at a hub (package_received_at_hub)
  'sent for delivery':                 { stage: 'SHIPPED',   flag: false },  // with the rider (out_for_delivery)
  'delivered':                         { stage: 'DELIVERED', flag: false },  // to the customer (delivered)
  'failed attempt by rider':           { stage: null,        flag: true  },  // a failed attempt, may be retried (1st_attempt_failed)
  'failed attempt & return to branch': { stage: null,        flag: true  },  // retry or return: unclear, so staff decide
  'cancelled':                         { stage: 'CANCELLED', flag: false },  // (delivery_failed_and_cancelled)
  'return to vendor':                  { stage: 'CANCELLED', flag: false },  // on its way back to us (return_at_transit_hub)
  'delivered to vendor':               { stage: 'CANCELLED', flag: false },  // back with us (package_returned)
  // What the live get_order_details really answers in `status` (read off the live account on
  // 2026-12-14, orders ZLI-1632 and ZHF-051): Open, Initiated, Received, Processing,
  // Re-Processing, Failed Attempt, Cancelled, Return To Vendor, Delivered To Vendor, Completed.
  // The dashboard words above ("Delivered", "Sent for Delivery") are its other field,
  // status_after_warehouse. Until these were listed, a delivered parcel stayed SHIPPED for good.
  'initiated':                         { stage: 'SHIPPED',   flag: false },  // collected from us by their rider
  'processing':                        { stage: 'SHIPPED',   flag: false },  // between hubs, or out with the rider
  're processing':                     { stage: 'SHIPPED',   flag: false },  // "Re-Processing": going out again after a failed attempt
  'failed attempt':                    { stage: null,        flag: true  },  // a failed attempt, may be retried
  'completed':                         { stage: 'DELIVERED', flag: false },  // "has been delivered to the customer"; a return ends as Delivered To Vendor
}

const pndPolledKey = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, ' ').replace(/\s*&\s*/g, ' & ')

/** The polled status's effect on the order, or null when the word is not known. */
export function mapPndPolledStatus(raw: string): PndPolledMapped | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  const hit = PND_POLLED_STATUS[pndPolledKey(raw)]
  return hit ? { ...hit, label: raw.trim() } : null
}

/**
 * The current status in a get_order_details record: `status`, or when that is empty the
 * latest entry of `status_logs` (by timestamp; the last one on a tie or an unreadable time).
 */
export function pndPolledCurrentStatus(d: { status?: unknown; status_logs?: unknown } | null | undefined): string | null {
  if (!d) return null
  if (typeof d.status === 'string' && d.status.trim()) return d.status.trim()
  const logs = Array.isArray(d.status_logs) ? d.status_logs : []
  let best: { status: string; t: number } | null = null
  for (const l of logs) {
    const s = l && typeof l === 'object' ? (l as { status?: unknown }).status : undefined
    if (typeof s !== 'string' || !s.trim()) continue
    const ts = (l as { timestamp?: unknown }).timestamp
    const t = typeof ts === 'string' ? Date.parse(ts.replace(' ', 'T')) : NaN
    const tt = Number.isFinite(t) ? t : -Infinity
    if (!best || tt >= best.t) best = { status: s.trim(), t: tt }
  }
  return best?.status ?? null
}

export function mapPndStatus(raw: string): number {
  // A polled word first: "Completed" and "Processing" hold none of the substrings below.
  const polled = mapPndPolledStatus(raw)?.stage
  if (polled === 'DELIVERED') return STAGE.DELIVERED
  if (polled === 'SHIPPED')   return STAGE.SHIPPED
  if (polled === 'CANCELLED') return -1
  const s = raw.toLowerCase()
  if (isFailed(s))                                return -1
  if (isOutForDelivery(s))                        return STAGE.SHIPPED
  if (s.includes('deliver'))                      return STAGE.DELIVERED
  if (s.includes('transit'))                      return STAGE.SHIPPED
  if (s.includes('picked') || s.includes('pickup_success')) return STAGE.PROCESSING
  return STAGE.CONFIRMED
}
