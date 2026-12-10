import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/auth'
import { getSiteSettings } from '@/lib/site-settings'
import { applyDue } from '@/lib/vendor-orders/actions'
import { customerMayCancel, customerStage, type Stage } from '@/lib/vendor-orders/lifecycle'
import { getSellingTexts } from '@/lib/vendor-orders/settings'
import { trackingLink } from '@/lib/vendor-orders/selling-settings'
import { returnsLine } from '@/lib/vendor-orders/split'
import { partnerName } from '@/lib/print/label-partner'

// A seller's package, for the order's owner only: the shop, the stage in the customer's words, the
// courier and tracking (a link only from the admin's courier list or the site's own page, never a
// string a seller typed), the seller's phone once accepted, and the other packages of the checkout.
// No switch is read: an order that exists is shown whatever the switches say. Due deadlines are
// applied first, so a stalled cron never shows a stale stage. 404 for a house order.

const FAILED_ATTEMPT = 'delivery_attempt_failed'

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'Not authenticated' }, { status: 401 })
  const { id } = await ctx.params

  // any-order: the signed-in customer's own order; a house order answers 404 below
  const own = await prisma.order.findUnique({ where: { id }, select: { userId: true, shopId: true } })
  if (!own || own.userId !== user.sub || !own.shopId) return Response.json({ error: 'Order not found' }, { status: 404 })

  await applyDue(id).catch(e => console.warn('[package] applyDue failed (non-fatal):', e))

  // any-order: the same order, read again after any deadline was applied
  const order = await prisma.order.findUnique({
    where: { id },
    select: {
      id: true, orderCode: true, packageNo: true, packageCount: true, checkoutId: true, shopId: true,
      vendorOrder: { select: { stage: true, late: true, cancelledBy: true, reviewReason: true, acceptedAt: true } },
    },
  })
  const vo = order?.vendorOrder
  if (!order?.shopId || !vo) return Response.json({ error: 'Order not found' }, { status: 404 })

  const [shop, shipment, last, texts, settings] = await Promise.all([
    prisma.shop.findUnique({ where: { id: order.shopId }, select: { name: true, slug: true, phone: true } }),
    prisma.shipment.findFirst({
      where: { orderId: id, cancelledAt: null }, orderBy: { bookedAt: 'desc' },
      select: { provider: true, carrierKey: true, trackingId: true },
    }),
    // any-order: the latest timeline row of the same order
    prisma.orderStatusLog.findFirst({ where: { orderId: id }, orderBy: { createdAt: 'desc' }, select: { rawStatus: true } }),
    getSellingTexts(),
    getSiteSettings(),
  ])
  const stage = vo.stage as Stage
  const code = order.orderCode ?? order.id.slice(0, 8).toUpperCase()

  let courier: string | null = null
  let trackingUrl: string | null = null
  if (shipment) {
    if (shipment.provider === 'MANUAL') {
      // Never the seller's typed name (carrierName): free text that is never shown to a customer.
      courier = texts.couriers.find(c => c.key === shipment.carrierKey)?.name ?? "the seller's courier"
      trackingUrl = trackingLink(texts.couriers, shipment.carrierKey, shipment.trackingId)
    } else {
      courier = partnerName(shipment.provider) ?? "the seller's courier"
      trackingUrl = `${settings.storeUrl.replace(/\/+$/, '')}/track-order/${encodeURIComponent(code)}`
    }
  }

  const siblings = order.checkoutId
    // any-order: the other packages of the customer's own checkout, house order included
    ? await prisma.order.findMany({
        where: { checkoutId: order.checkoutId, userId: user.sub, id: { not: id } },
        orderBy: { packageNo: 'asc' },
        select: { id: true, orderCode: true, status: true, shopId: true },
      })
    : []
  const shopIds = [...new Set(siblings.map(s => s.shopId).filter((x): x is string => !!x))]
  const names = new Map(
    (shopIds.length ? await prisma.shop.findMany({ where: { id: { in: shopIds } }, select: { id: true, name: true } }) : []).map(s => [s.id, s.name]),
  )

  return Response.json({
    shop: { name: shop?.name ?? '', slug: shop?.slug ?? '' },
    packageNo: order.packageNo,
    packageCount: order.packageCount,
    stage,
    stageText: customerStage(stage, { cancelledBy: vo.cancelledBy, reviewReason: vo.reviewReason, attemptFailed: stage === 'HANDED_OVER' && last?.rawStatus === FAILED_ATTEMPT }),
    canCancel: customerMayCancel(stage, vo.late),
    courier,
    trackingId: shipment?.trackingId ?? null,
    trackingUrl,
    // From acceptance on, so a shopper can ask about a late parcel; never after the shopper cancelled.
    sellerPhone: vo.acceptedAt && vo.cancelledBy !== 'CUSTOMER' ? shop?.phone ?? null : null,
    returnsLine: returnsLine(shop?.name ?? 'the seller'),
    siblings: siblings.map(s => ({
      orderId: s.id, orderCode: s.orderCode, status: s.status,
      shopName: s.shopId ? names.get(s.shopId) ?? '' : settings.siteName,
    })),
  })
}
