import 'server-only'

// Applies a delivery partner's status to one of the platform's own orders: the status log,
// the forward-only advance, COD marked paid on DELIVERED, stock put back on CANCELLED, and
// the customer / staff notifications. Shared by the Pick & Drop webhook (processPndWebhookEvent),
// the Hello Service webhook and the delivery-status cron.
//
// House orders only, like the Pick & Drop webhook it was taken from: a seller's parcel is
// applied by the vendor-selling work with the seller's own account.

import { prisma } from '@/lib/prisma'
import { notifyDeliveryDispatched } from '@/lib/notify-delivery-dispatched'
import { notifyPaymentReceipt } from '@/lib/notify-payment-receipt'
import { render as renderEmail } from '@/lib/emails/registry'
import { sendEmailLogged } from '@/lib/email'
import { getSiteSettings } from '@/lib/site-settings'
import { pushOrderEvent, pushOrderStatusToStaff } from '@/lib/push'
import { restoreStockForOrder } from '@/lib/restore-stock'
import { notifyAdminStatusChange } from '@/lib/notify-admin-status'
import { awardLoyaltyForOrder } from '@/lib/loyalty'
import { rewardReferralForOrder } from '@/lib/referral'
import { settleOrderCount } from '@/lib/catalog/shop-day'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'
import { canAdvanceStatus, type MappedStatus } from '@/lib/delivery/status'
import { mapHsnStatus } from '@/lib/delivery/hsn-status'
import { mapPndPolledStatus } from '@/lib/tracking-map'
import { partnerName } from '@/lib/print/label-partner'
import type { DeliveryExceptionKind } from '@/lib/emails/types'

export type CarrierSource = 'PICKNDROP' | 'HELLOSERVICE'

// The names a customer reads, the same as the printed label's.
const COURIER_NAME: Record<CarrierSource, string> = { PICKNDROP: partnerName('PICKNDROP')!, HELLOSERVICE: partnerName('HELLOSERVICE')! }
const LOG_TAG: Record<CarrierSource, string> = { PICKNDROP: 'pickndrop-webhook', HELLOSERVICE: 'helloservice-status' }

export interface ApplyCarrierStatusArgs {
  orderId:   string
  source:    CarrierSource
  /** The partner's status verbatim (or 'comment' for a staff remark). */
  rawStatus: string
  /** The order status to move to, or null to leave the order alone. */
  stage:     MappedStatus | null
  /** True: staff should look at this (stored as `flagged: true` in the log's payload). */
  flag?:     boolean
  comment?:  string | null
  epodUrl?:  string | null
  /** When the partner says it happened; the log's time. */
  at?:       Date | null
  payload?:  unknown
  /**
   * Per-status notifications from the partner's own table (Pick & Drop). They fire on every
   * event that carries them, as the Pick & Drop webhook always did. Without them the defaults
   * fire only when the order really moved: a push on SHIPPED (the booking already mailed the
   * customer), the delivered mail and a push on DELIVERED.
   */
  notify?: {
    emailKind?:      DeliveryExceptionKind | 'DISPATCHED' | 'DELIVERED'
    pushTitle?:      string
    trackingNumber?: string | null
  }
}

export interface ApplyCarrierStatusResult {
  /** The order row changed (its status or its payment). */
  changed:       boolean
  /** A status log row was written (false only when no house order has that id). */
  logged:        boolean
  /** The status the order was set to (with `notify`, also a same-status rewrite, as before). */
  advanced:      MappedStatus | null
  /** Names of the notifications fired. */
  notifications: string[]
}

export async function applyCarrierStatus(args: ApplyCarrierStatusArgs): Promise<ApplyCarrierStatusResult> {
  const result: ApplyCarrierStatusResult = { changed: false, logged: false, advanced: null, notifications: [] }
  const order = await prisma.order.findFirst({
    where:  { id: args.orderId, ...HOUSE_ORDER },
    select: { id: true, userId: true, status: true, paymentStatus: true, paymentMethod: true, transactionId: true },
  })
  if (!order) return result
  const tag = LOG_TAG[args.source]

  // Persist the log first so even if downstream notifications fail, we keep the audit row.
  const payload = args.flag
    ? { flagged: true, event: (args.payload ?? null) as object | null }
    : (args.payload as object | undefined)
  // any-order: the order was found among house orders only, above
  await prisma.orderStatusLog.create({
    data: {
      orderId:      order.id,
      source:       args.source,
      rawStatus:    args.rawStatus,
      mappedStatus: args.stage,
      comment:      args.comment ?? null,
      epodUrl:      args.epodUrl ?? null,
      ...(payload !== undefined ? { payload } : {}),
      ...(args.at ? { createdAt: args.at } : {}),
    },
  })
  result.logged = true

  // Advance order.status if the stage says so AND we wouldn't regress.
  const current = (order.status ?? 'PENDING') as MappedStatus
  const dataUpdate: Record<string, unknown> = {}
  if (args.stage && canAdvanceStatus(current, args.stage)) {
    dataUpdate.status = args.stage
    // A partner with its own table re-reports a same-status event (as before); otherwise only a real move counts.
    if (args.notify || args.stage !== current) result.advanced = args.stage
  }
  // Flip payment status when delivered + COD.
  let firePaymentReceipt = false
  if (args.stage === 'DELIVERED' && order.paymentMethod === 'COD' && order.paymentStatus !== 'PAID') {
    dataUpdate.paymentStatus = 'PAID'
    firePaymentReceipt = true
  }
  result.changed = (dataUpdate.status !== undefined && dataUpdate.status !== current) || firePaymentReceipt
  if (Object.keys(dataUpdate).length > 0) {
    await prisma.order.update({ where: { id: order.id, ...HOUSE_ORDER }, data: dataUpdate })
    // The courier moved the order on (or cancelled it, or it was paid on delivery): keep the
    // shop's day count in line. Never throws.
    await settleOrderCount(order.id)
  }

  // When the partner cancels the order, restore stock so the inventory ledger stays
  // honest. Idempotent — re-firing the webhook won't double-credit.
  if (dataUpdate.status === 'CANCELLED') {
    await restoreStockForOrder(order.id, args.source === 'PICKNDROP' ? 'PICKNDROP' : 'SYSTEM').catch(e =>
      console.warn(`[${tag}] stock restore failed (non-fatal):`, e),
    )
  }

  // Award loyalty points on delivery (idempotent; no-op if disabled, guest, or
  // already awarded by the admin status update).
  if (dataUpdate.status === 'DELIVERED') {
    await awardLoyaltyForOrder(order.id).catch(e =>
      console.warn(`[${tag}] loyalty award failed (non-fatal):`, e),
    )
    await rewardReferralForOrder(order.id).catch(e =>
      console.warn(`[${tag}] referral reward failed (non-fatal):`, e),
    )
  }

  const emailKind = args.notify
    ? args.notify.emailKind
    : (result.advanced === 'DELIVERED' ? 'DELIVERED' : undefined)
  const pushTitle = args.notify
    ? args.notify.pushTitle
    : result.advanced === 'DELIVERED' ? 'Order delivered!'
    : result.advanced === 'SHIPPED' ? 'Your order has been picked up'
    : undefined

  // Fan-out notifications.
  switch (emailKind) {
    case 'DISPATCHED':
      notifyDeliveryDispatched({ orderId: order.id, courierName: COURIER_NAME[args.source], trackingNumber: args.notify?.trackingNumber ?? null })
      result.notifications.push('delivery-dispatched')
      break
    case 'DELIVERED':
      await sendShipmentUpdate(order.id, 'DELIVERED', tag)
      result.notifications.push('shipment-update:DELIVERED')
      break
    case 'PICKUP_FAILED':
    case 'DELIVERY_ATTEMPT_FAILED':
    case 'REDELIVERY':
    case 'REATTEMPTS_FAILED':
    case 'CANCELLED':
      await sendDeliveryException(order.id, emailKind, args.comment ?? null)
      result.notifications.push(`delivery-exception:${emailKind}`)
      break
  }

  if (firePaymentReceipt) {
    notifyPaymentReceipt({ orderId: order.id, method: 'COD', transactionId: order.transactionId })
    result.notifications.push('payment-receipt')
  }

  // Opt-in admin alert when the partner advanced the order's status.
  if (result.advanced) {
    notifyAdminStatusChange({ orderId: order.id, status: result.advanced, source: COURIER_NAME[args.source] })
    pushOrderStatusToStaff(order.id, result.advanced)   // vendor-app push (carrier-driven)
    result.notifications.push('admin-status-change')
  }

  if (pushTitle) {
    // Pass the order's owner so registered devices actually receive the push.
    // pushOrderEvent early-returns on a null userId (guest orders get no push).
    pushOrderEvent({
      userId:  order.userId,
      orderId: order.id,
      title:   pushTitle,
      body:    args.comment ?? '',
    }).catch(() => {})
    result.notifications.push('push')
  }

  return result
}

/** The raw status of the order's latest log from this partner, or null. */
export async function lastCarrierStatus(orderId: string, source: CarrierSource): Promise<string | null> {
  // any-order: callers pass an order found among house orders
  const row = await prisma.orderStatusLog.findFirst({
    where:   { orderId, source, NOT: { rawStatus: 'comment' } },
    orderBy: { createdAt: 'desc' },
    select:  { rawStatus: true },
  })
  return row?.rawStatus ?? null
}

/**
 * Applies a status Hello Service's bulk-status answered for a house order (webhook and cron).
 * The same status as the order's last Hello Service log is skipped, so repeats and polls write
 * nothing. A flagged or unknown status is logged for staff and changes nothing on the order.
 */
export async function applyHsnStatus(orderId: string, rawStatus: string, payload?: unknown): Promise<ApplyCarrierStatusResult & { skipped: boolean; flagged: boolean }> {
  if ((await lastCarrierStatus(orderId, 'HELLOSERVICE')) === rawStatus) {
    return { changed: false, logged: false, advanced: null, notifications: [], skipped: true, flagged: false }
  }
  const m = mapHsnStatus(rawStatus)
  if (m.flag) console.warn(`[helloservice-status] order=${orderId} status "${rawStatus}" flagged for staff; order unchanged`)
  const r = await applyCarrierStatus({
    orderId,
    source:    'HELLOSERVICE',
    rawStatus,
    stage:     m.stage,
    flag:      m.flag,
    comment:   m.flag ? `Needs staff: Hello Service says "${m.label}"` : null,
    payload,
  })
  return { ...r, skipped: false, flagged: m.flag }
}

/**
 * Applies a status Pick & Drop's get_order_details answered for a house order (the re-check
 * cron). The same word as the order's last Pick & Drop log is skipped, so a stuck parcel polled
 * every run writes nothing. A word not in mapPndPolledStatus is logged to the console only and
 * changes nothing (spec fix 6). A flagged word is logged for staff with the order left alone.
 * No `notify` table and no `at`: the defaults fire only on a real move, and the log is dated now.
 */
export async function applyPndPolledStatus(orderId: string, rawStatus: string, payload?: unknown): Promise<ApplyCarrierStatusResult & { skipped: boolean; flagged: boolean; unmapped: boolean }> {
  const none = { changed: false, logged: false, advanced: null, notifications: [] as string[] }
  const m = mapPndPolledStatus(rawStatus)
  if (!m) {
    console.warn(`[pickndrop-poll] order=${orderId} status "${rawStatus}" is not in the polled map; order unchanged, nothing written`)
    return { ...none, skipped: false, flagged: false, unmapped: true }
  }
  if ((await lastCarrierStatus(orderId, 'PICKNDROP')) === rawStatus) {
    return { ...none, skipped: true, flagged: false, unmapped: false }
  }
  if (m.flag) console.warn(`[pickndrop-poll] order=${orderId} status "${rawStatus}" flagged for staff; order unchanged`)
  const r = await applyCarrierStatus({
    orderId,
    source:    'PICKNDROP',
    rawStatus,
    stage:     m.stage,
    flag:      m.flag,
    comment:   m.flag ? `Needs staff: Pick & Drop says "${m.label}"` : null,
    payload,
  })
  return { ...r, skipped: false, flagged: m.flag, unmapped: false }
}

// ── Side-effects helpers ────────────────────────────────────────────────────

async function sendShipmentUpdate(orderId: string, status: 'SHIPPED' | 'DELIVERED' | 'CANCELLED', source: string): Promise<void> {
  const order = await prisma.order.findUnique({
    where: { id: orderId, ...HOUSE_ORDER },
    select: { id: true, orderCode: true, name: true, email: true, shippingOption: true, trackingUrl: true },
  })
  if (!order?.email) return
  const settings = await getSiteSettings()
  const { subject, html } = await renderEmail('shipment-update', {
    orderId:        order.id,
    recipientName:  order.name,
    status,
    trackingUrl:    null,                                       // internal page only
    shippingOption: order.shippingOption ?? null,
    siteUrl:        settings.storeUrl,
    siteName:       settings.siteName,
    tagline:        settings.seo.description,
  })
  await sendEmailLogged('shipment-update', { to: order.email, subject, html, context: { orderId: order.id, status, source } })
}

async function sendDeliveryException(orderId: string, kind: DeliveryExceptionKind, comment: string | null): Promise<void> {
  const order = await prisma.order.findUnique({
    where: { id: orderId, ...HOUSE_ORDER },
    select: { id: true, orderCode: true, name: true, email: true },
  })
  if (!order?.email) return
  const settings = await getSiteSettings()
  const code     = order.orderCode ?? order.id.slice(0, 8).toUpperCase()
  const { subject, html } = await renderEmail('delivery-exception', {
    orderId:       order.id,
    orderCode:     order.orderCode,
    recipientName: order.name,
    kind,
    comment,
    orderUrl:      `${settings.storeUrl}/track-order/${encodeURIComponent(code)}`,
    siteUrl:       settings.storeUrl,
    siteName:      settings.siteName,
    tagline:       settings.seo.description,
  })
  await sendEmailLogged('delivery-exception', { to: order.email, subject, html, context: { orderId: order.id, kind } })
}
