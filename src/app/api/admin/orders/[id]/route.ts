import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { pushOrderEvent, pushOrderStatusToStaff } from '@/lib/push'
import { sendEmailLogged } from '@/lib/email'
import { render as renderEmail } from '@/lib/emails/registry'
import { getSiteSettings } from '@/lib/site-settings'
import { notifyPaymentReceipt } from '@/lib/notify-payment-receipt'
import { restoreStockForOrder } from '@/lib/restore-stock'
import { cancelBookings } from '@/lib/delivery/cancel-booking'
import { notifyAdminStatusChange } from '@/lib/notify-admin-status'
import { awardLoyaltyForOrder } from '@/lib/loyalty'
import { rewardReferralForOrder } from '@/lib/referral'
import { requireRole } from '@/lib/auth'
import { settleOrderCount } from '@/lib/catalog/shop-day'
import { HOUSE_ORDER, vendorOrderRefusal } from '@/lib/vendor-orders/house'
import { staffLogDetail } from '@/lib/delivery/status-log-text'

// A seller's order is neither read nor moved here: every handler refuses an order with a shop
// (vendor orders are read under Vendors, Orders, which is ADMIN only).

/**
 * The order's lines, with the store a line was sold from when it came from another store's offer
 * (the page shows "Store: Bala Pasa"). An offer deleted since (with its product) has no name: the
 * line is shown as before. Used by GET and PATCH, so the label survives a status change.
 */
async function withOfferStores<T extends { offerId: string | null }>(items: T[]): Promise<(T & { offerStore?: string })[]> {
  const ids = [...new Set(items.map(i => i.offerId).filter((x): x is string => !!x))]
  if (ids.length === 0) return items
  const stores = new Map((await prisma.productOffer.findMany({
    where:  { id: { in: ids } },
    select: { id: true, shop: { select: { name: true } } },
  }).catch(() => [])).map(o => [o.id, o.shop.name]))
  return items.map(i => (i.offerId && stores.has(i.offerId) ? { ...i, offerStore: stores.get(i.offerId)! } : i))
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  try {
    // any-order: reads only the shop, to refuse a seller's order before anything changes
    const head = await prisma.order.findUnique({ where: { id }, select: { shopId: true } })
    const refused = vendorOrderRefusal(head)
    if (refused) return refused
    const body = await req.json()
    const data: Record<string, unknown> = {}
    const allowed = ['status','paymentStatus','notes','name','phone','email',
      'address','house','road','city','lat','lng','deliveryCharge',
      'shippingOption','pathaoOrderId','pathaoHash','trackingUrl']
    for (const key of allowed) {
      if (body[key] !== undefined) data[key] = body[key] === '' ? null : body[key]
    }
    // any-order: refused above for an order with a shop
    const order = await prisma.order.update({
      where: { id }, data,
      include: { items: true },
    })

    // Keep the shop's day count in line with the order: a confirmation or a payment counts
    // it, a cancellation on the same Nepal day gives the place back. Saving twice changes
    // nothing. It never throws and never changes this answer.
    if (body.status !== undefined || body.paymentStatus !== undefined) await settleOrderCount(order.id)

    // Push + WhatsApp + Email on status changes. Settings fetched once and
    // shared across any email this PATCH triggers.
    const emailSettings = await getSiteSettings()
    function maybeSendStatusEmail(status: 'SHIPPED' | 'DELIVERED' | 'CANCELLED') {
      if (!order.email) return
      ;(async () => {
        try {
          const { subject, html } = await renderEmail('shipment-update', {
            orderId:        order.id,
            recipientName:  order.name,
            status,
            trackingUrl:    order.trackingUrl ?? null,
            shippingOption: order.shippingOption ?? null,
            siteUrl:        emailSettings.storeUrl,
            siteName:       emailSettings.siteName,
            tagline:        emailSettings.seo.description,
          })
          await sendEmailLogged('shipment-update', { to: order.email!, subject, html, context: { orderId: order.id, status } })
        } catch (e) {
          console.warn('[orders PATCH] status email failed (non-fatal):', e)
        }
      })()
    }

    if (body.status === 'SHIPPED') {
      if (order.trackingUrl && order.phone) {
        import('@/lib/notifications').then(({ sendShippingNotification }) =>
          sendShippingNotification(order.id, order.phone, order.trackingUrl!).catch(() => {})
        ).catch(() => {})
      }
      pushOrderEvent({
        userId:  order.userId,
        orderId: order.id,
        title:   '🚚 Your order is on its way!',
        body:    `Order #${order.id.slice(0, 8).toUpperCase()} has been shipped via Pathao.${order.trackingUrl ? ' Tap to track.' : ''}`,
      }).catch(() => {})
      maybeSendStatusEmail('SHIPPED')
    }

    if (body.status === 'DELIVERED') {
      pushOrderEvent({
        userId:  order.userId,
        orderId: order.id,
        title:   '✅ Order Delivered!',
        body:    `Order #${order.id.slice(0, 8).toUpperCase()} was delivered. Enjoy your purchase!`,
      }).catch(() => {})
      maybeSendStatusEmail('DELIVERED')
      // Award loyalty points (idempotent; no-op if disabled, guest, or already
      // awarded — e.g. the PnD webhook also marked it delivered).
      awardLoyaltyForOrder(order.id).catch(e => console.warn('[orders PATCH] loyalty award failed (non-fatal):', e))
      // Referral reward on the referee's first delivered order (idempotent).
      rewardReferralForOrder(order.id).catch(e => console.warn('[orders PATCH] referral reward failed (non-fatal):', e))
    }

    if (body.status === 'CANCELLED') {
      pushOrderEvent({
        userId:  order.userId,
        orderId: order.id,
        title:   '❌ Order Cancelled',
        body:    `Order #${order.id.slice(0, 8).toUpperCase()} has been cancelled. Contact support if this was unexpected.`,
      }).catch(() => {})
      maybeSendStatusEmail('CANCELLED')
      // Restore stock so the inventory ledger stays honest. Idempotent: a
      // second cancel is a no-op because the helper checks for an existing
      // RETURN log keyed on this orderId.
      restoreStockForOrder(order.id, 'ADMIN').catch(e =>
        console.warn('[orders PATCH] stock restore failed (non-fatal):', e),
      )
      // Propagate cancellation to the carrier — otherwise cancelling the ORDER
      // leaves the parcel live on Pick & Drop / Pathao. (This is separate from
      // the "Cancel Delivery" action, which hits cancel-delivery; cancelling the
      // order via status must do the same.) Best-effort, non-blocking.
      cancelBookings(order)
        .then(({ warnings, manualSteps }) => {
          for (const w of [...warnings, ...manualSteps]) console.warn('[orders PATCH] delivery cancel (non-fatal):', w)
        })
        .catch(e => console.warn('[orders PATCH] delivery cancel failed (non-fatal):', String(e)))
    }

    // Opt-in admin alert on ANY status change (off by default; gated inside the
    // helper). Covers PENDING…DELIVERED/CANCELLED, not just the ones with a
    // customer email above. Fire-and-forget.
    if (body.status) {
      notifyAdminStatusChange({ orderId: order.id, status: String(body.status), source: 'Admin' })
      // Vendor-app push on every status change (not gated by the email opt-in).
      pushOrderStatusToStaff(order.id, String(body.status))
    }

    if (body.paymentStatus === 'PAID' && order.paymentStatus === 'PAID') {
      pushOrderEvent({
        userId:  order.userId,
        orderId: order.id,
        title:   '💳 Payment Confirmed',
        body:    `Rs. ${Math.round(order.total).toLocaleString('en-IN')} payment received for order #${order.id.slice(0, 8).toUpperCase()}.`,
      }).catch(() => {})
      // Receipt email — fires for COD-collected-on-delivery and any other
      // admin-driven mark-as-paid action. The dedicated wallet callback in
      // /api/payment/verify already covers eSewa + Khalti synchronously, but
      // this catches admin overrides too.
      notifyPaymentReceipt({
        orderId:       order.id,
        method:        order.paymentMethod,
        transactionId: order.transactionId,
      })
    }

    // Pickup-ready email — only when this order is store-pickup AND status
    // just transitioned to PROCESSING. We don't have a clean "previous status"
    // in scope, so we fire whenever the PATCH explicitly set status=PROCESSING
    // (idempotent: a duplicate click will send a duplicate email but that's
    // rare enough to ignore for now).
    if (body.status === 'PROCESSING' && order.shippingProvider === 'STORE_PICKUP' && order.email) {
      ;(async () => {
        try {
          // STORE_ADDRESS isn't surfaced by getSiteSettings yet — pull directly
          // from app_settings so the email shows the configured pickup point.
          const rows = await prisma.$queryRaw<{ value: string }[]>`
            SELECT value FROM app_settings WHERE key = 'STORE_ADDRESS' LIMIT 1
          `
          const storeAddress = rows[0]?.value?.trim() || 'Our store'
          const code = order.orderCode ?? order.id.slice(0, 8).toUpperCase()
          const { subject, html } = await renderEmail('pickup-ready', {
            orderId:       order.id,
            orderCode:     order.orderCode,
            recipientName: order.name,
            storeAddress,
            storeHours:    null,
            pickupWindow:  null,
            orderUrl:      `${emailSettings.storeUrl}/track-order/${encodeURIComponent(code)}`,
            siteUrl:       emailSettings.storeUrl,
            siteName:      emailSettings.siteName,
            tagline:       emailSettings.seo.description,
          })
          await sendEmailLogged('pickup-ready', { to: order.email!, subject, html, context: { orderId: order.id } })
        } catch (e) {
          console.warn('[orders PATCH] pickup-ready failed (non-fatal):', e)
        }
      })()
    }

    return Response.json({ ...order, items: await withOfferStores(order.items), createdAt: order.createdAt.toISOString(), updatedAt: order.updatedAt.toISOString() })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}

export async function GET(_: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  try {
    // any-order: reads the order to refuse one with a shop just below, before anything is answered
    const order = await prisma.order.findUnique({
      where: { id },
      include: { items: true },
    })
    if (!order) return Response.json({ error: 'Not found' }, { status: 404 })
    const refused = vendorOrderRefusal(order)
    if (refused) return refused
    // Carrier/admin status timeline — the granular logistics sub-states
    // (pickup, hub, out-for-delivery, …) that roll up to order.status.
    // any-order: the order was refused above when it has a shop
    const timeline = await prisma.orderStatusLog.findMany({
      where:   { orderId: id },
      orderBy: { createdAt: 'asc' },
      select:  { id: true, source: true, rawStatus: true, mappedStatus: true, comment: true, payload: true, createdAt: true },
    })
    return Response.json({
      ...order,
      items: await withOfferStores(order.items),
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
      // Staff actions keep their detail (before values, reason, who) in the payload, never in the
      // comment the customer can read: it is put into words here, for staff only.
      timeline:  timeline.map(({ payload, ...t }) => ({
        ...t, comment: staffLogDetail(t.rawStatus, payload) ?? t.comment, createdAt: t.createdAt.toISOString(),
      })),
    })
  } catch {
    return Response.json({ error: 'Failed' }, { status: 500 })
  }
}

// DELETE /api/admin/orders/[id] — hard-remove an order (ADMIN only). For cleaning
// up test/erroneous orders, so it does NOT restore stock or refund — use Cancel
// for that. Removes status logs + line items first (the OrderItem FK has no
// cascade), then the order, in one transaction. Other orderId references
// (gift-card/store-credit/referral ledgers, returns) are bare columns and remain
// as historical records.
export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  try {
    // any-order: reads only the shop, to refuse a seller's order before anything changes
    const head = await prisma.order.findUnique({ where: { id }, select: { shopId: true } })
    const refused = vendorOrderRefusal(head)
    if (refused) return refused
    // any-order: the order was refused above when it has a shop (status logs have no relation)
    await prisma.$transaction([
      prisma.orderStatusLog.deleteMany({ where: { orderId: id } }),
      prisma.orderItem.deleteMany({ where: { orderId: id, order: HOUSE_ORDER } }),
      prisma.order.delete({ where: { id, ...HOUSE_ORDER } }),
    ])
    return Response.json({ success: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg }, { status: 500 })
  }
}
