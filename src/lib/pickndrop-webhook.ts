import 'server-only'

import { prisma } from '@/lib/prisma'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'
import { parsePndTimestamp } from '@/lib/pnd-time'
import { applyCarrierStatus } from '@/lib/delivery/apply-status'
import type { DeliveryExceptionKind } from '@/lib/emails/types'
import type { PndEventRead } from '@/lib/pnd-webhook-payload'

// ── PnD event shape ─────────────────────────────────────────────────────────

export interface PndWebhookEvent {
  tracking_number: string
  status:          string
  timestamp:       string
  comments?:       string | null
  epod?:           string | null
  package_type?:   string | null
}

// ── Status map ──────────────────────────────────────────────────────────────
//
// Each PnD raw status maps to:
//   - mappedStatus: an OrderStatus value to *advance* to, OR null to leave alone
//   - paidOnCod:     true → also flip paymentStatus → PAID (applyCarrierStatus does this for every DELIVERED)
//   - emailKind:     which customer email to fire (if any)
//   - pushTitle:     push notification headline (if any)
//   - dispatchedCourier: if set, fire delivery-dispatched email with this name
//
// "Advance" means: only flip when the new status is later in our flow.
// We never regress (e.g., once DELIVERED we don't move back to SHIPPED).

import { canAdvanceStatus, type MappedStatus } from '@/lib/delivery/status'
export { canAdvanceStatus, type MappedStatus }

interface Mapping {
  mappedStatus:       MappedStatus | null
  paidOnCod?:         boolean
  emailKind?:         DeliveryExceptionKind | 'DISPATCHED' | 'DELIVERED'
  pushTitle?:         string
}

export const PND_STATUS_MAP: Record<string, Mapping> = {
  package_pickup_assigned:                          { mappedStatus: null },
  waiting_for_drop_off:                             { mappedStatus: null },
  package_pickup_success:                           { mappedStatus: 'SHIPPED', emailKind: 'DISPATCHED', pushTitle: 'Your order has been picked up' },
  package_arrived_at_hub:                           { mappedStatus: 'SHIPPED' },
  package_received_at_hub:                          { mappedStatus: 'SHIPPED' },
  received_at_lastmile_station:                     { mappedStatus: 'SHIPPED' },
  package_ready_to_dispatch_last_mile_station:      { mappedStatus: 'SHIPPED' },
  package_dispatched_to_last_mile_station_transporter: { mappedStatus: 'SHIPPED' },
  package_stationed_in_from_transporter:            { mappedStatus: 'SHIPPED' },
  ready_for_dispatched_last_mile_hero:              { mappedStatus: 'SHIPPED' },
  out_for_delivery:                                 { mappedStatus: 'SHIPPED', pushTitle: 'Out for delivery' },
  about_to_deliver:                                 { mappedStatus: 'SHIPPED', pushTitle: 'Your rider is nearby' },
  delivered:                                        { mappedStatus: 'DELIVERED', paidOnCod: true, emailKind: 'DELIVERED', pushTitle: 'Order delivered!' },

  // Pickup-side failure (rare for our flow; logged but no customer email)
  package_pickup_1st_attempt_failed:                { mappedStatus: null, emailKind: 'PICKUP_FAILED' },
  package_pickup_reattempt_failed:                  { mappedStatus: null, emailKind: 'PICKUP_FAILED' },

  '1st_attempt_failed':                             { mappedStatus: null, emailKind: 'DELIVERY_ATTEMPT_FAILED' },
  package_redelivery:                               { mappedStatus: null, emailKind: 'REDELIVERY' },
  package_reattempts_failed:                        { mappedStatus: 'CANCELLED', emailKind: 'REATTEMPTS_FAILED' },
  delivery_failed_and_cancelled:                    { mappedStatus: 'CANCELLED', emailKind: 'CANCELLED' },

  return_at_transit_hub:                            { mappedStatus: 'CANCELLED', emailKind: 'CANCELLED' },
  package_returned_from_transit_hub_to_transporter: { mappedStatus: 'CANCELLED' },
  received_from_transporter_to_dispatched_hub:      { mappedStatus: 'CANCELLED' },
  fd_package_ready_to_return_to_shipper:            { mappedStatus: 'CANCELLED' },
  package_returned:                                 { mappedStatus: 'CANCELLED', emailKind: 'CANCELLED' },
  package_returned_from_lastmile_sation_to_transporter: { mappedStatus: 'CANCELLED' },
  cr_package_ready_to_delivered_to_qcc:             { mappedStatus: 'CANCELLED' },
}

// ── Idempotency helper ──────────────────────────────────────────────────────

export async function alreadyLogged(orderId: string, rawStatus: string, isoTimestamp: string | null): Promise<boolean> {
  // We treat (orderId, rawStatus, timestamp) as the unique key. Without a real
  // composite unique constraint we just query — webhook volume is low.
  // any-order: called only with an order found among house orders (processPndWebhookEvent)
  const existing = await prisma.orderStatusLog.findFirst({
    where: {
      orderId,
      rawStatus,
      ...(isoTimestamp ? { createdAt: { gte: new Date(new Date(isoTimestamp).getTime() - 1000), lte: new Date(new Date(isoTimestamp).getTime() + 1000) } } : {}),
    },
    select: { id: true },
  })
  return existing != null
}

// ── Process a single event ──────────────────────────────────────────────────
//
// Caller responsibility: HMAC verification + parsing. This function assumes
// `event` is trusted JSON.

export interface ProcessResult {
  matched:     boolean
  orderId:     string | null
  logged:      boolean
  advanced:    MappedStatus | null
  notifications: string[]   // names of notifications fired, for return / logging
}

export async function processPndWebhookEvent(event: PndEventRead): Promise<ProcessResult> {
  const result: ProcessResult = { matched: false, orderId: null, logged: false, advanced: null, notifications: [] }

  // Find the order by tracking number. PnD may echo back the orderID we stored
  // (pndOrderId / pathaoOrderId) OR the vendorTrackingNumber we sent (our own
  // order.id) — match any of them so a real delivered event is never missed.
  // House orders only: this webhook takes unsigned posts and finds an order by bare id, so it
  // must never reach a seller's order (a seller's parcel is proved by its own courier read).
  // The bare id is known to the customer (it is in their success and track links), so it only
  // finds an order that holds a Pick & Drop booking: a post can never move an order no parcel
  // was booked for (a new COD order to DELIVERED and PAID).
  // Matched on every id the post carries (Pick & Drop's order ID, which is what a booking stores,
  // and the parcel's tracking code): see pnd-webhook-payload.ts.
  const bookedWithPnd = [{ pndOrderId: { not: null } }, { shippingProvider: 'PICKNDROP', pathaoOrderId: { not: null } }]
  const order = await prisma.order.findFirst({
    where: {
      ...HOUSE_ORDER,
      OR: event.ids.flatMap(tn => [
        { pndOrderId: tn }, { pathaoOrderId: tn }, { shippingProvider: 'PICKNDROP', carrierTrackingId: tn }, { id: tn, OR: bookedWithPnd },
      ]),
    },
    select: { id: true },
  })
  if (!order) return result   // matched stays false; caller returns 200 OK so PnD doesn't retry forever
  result.matched = true
  result.orderId = order.id

  // Normalize the status key so casing/spacing variants ("Delivered",
  // "out for delivery") still map to our snake_case keys.
  const mapping = PND_STATUS_MAP[normalizeStatus(event.status)] ?? { mappedStatus: null }
  const isoTs   = parsePndTimestamp(event.timestamp)?.toISOString() ?? null

  if (await alreadyLogged(order.id, event.status, isoTs)) {
    return result
  }

  // The status log, the advance, COD paid, stock, mails and pushes: shared with Hello Service.
  const applied = await applyCarrierStatus({
    orderId:   order.id,
    source:    'PICKNDROP',
    rawStatus: event.status,
    stage:     mapping.mappedStatus,
    comment:   event.comments ?? null,
    epodUrl:   event.epod ?? null,
    at:        isoTs ? new Date(isoTs) : null,
    payload:   event,
    notify:    { emailKind: mapping.emailKind, pushTitle: mapping.pushTitle, trackingNumber: event.tracking_number },
  })
  result.logged        = applied.logged
  result.advanced      = applied.advanced
  result.notifications = applied.notifications
  return result
}

// PnD status keys are snake_case lowercase; tolerate casing/spacing/dash variants
// (e.g. "Delivered", "Out For Delivery", "out-for-delivery") from any environment.
function normalizeStatus(s: string): string {
  return s.trim().toLowerCase().replace(/[\s-]+/g, '_')
}
