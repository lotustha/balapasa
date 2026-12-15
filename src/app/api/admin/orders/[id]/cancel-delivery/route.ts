import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { cancelBookings } from '@/lib/delivery/cancel-booking'
import { settleOrderCount } from '@/lib/catalog/shop-day'
import { HOUSE_ORDER, vendorOrderRefusal } from '@/lib/vendor-orders/house'

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  try {
    // any-order: a seller's order is refused just below; its booking is the seller's
    const order = await prisma.order.findUnique({ where: { id } })
    if (!order) return Response.json({ error: 'Order not found' }, { status: 404 })
    const refused = vendorOrderRefusal(order)
    if (refused) return refused

    // Cancel on the partner's side too, otherwise the parcel stays live on their
    // dashboard and re-assigning piles up duplicates. A failure is non-fatal: local
    // state is still cleared and the warning tells staff to cancel by hand.
    const { warnings, manualSteps } = await cancelBookings(order)

    // Clear the booking, revert status to PENDING. The customer's delivery charge,
    // total and cash to collect are left as they are (spec section 8): the charge was
    // fixed when the order was placed, and a later booking must not treat the order as
    // free delivery.
    const updated = await prisma.order.update({
      where: { id, ...HOUSE_ORDER },
      data: {
        pathaoOrderId:     null,
        pndOrderId:        null,
        pathaoHash:        null,
        carrierTrackingId: null,
        carrierCharge:     null,
        trackingUrl:       null,
        // The old parcel's cash amount goes with the parcel.
        carrierCod:          null,
        carrierCodCheckedAt: null,
        shippingOption:    null,
        status:            'PENDING',
        notes: order.notes
          ? `${order.notes}\n[Delivery cancelled]`.trim()
          : '[Delivery cancelled]',
      },
      include: { items: true },
    })
    // Back to PENDING: unless it is paid, the order no longer counts for its shop's day.
    await settleOrderCount(updated.id)

    const manualStep = manualSteps.length ? manualSteps.join(' ') : undefined
    const shown = [...warnings, ...manualSteps]
    return Response.json({
      ok: true,
      order: { ...updated, createdAt: updated.createdAt.toISOString(), updatedAt: updated.updatedAt.toISOString() },
      warnings: shown.length ? shown : undefined,
      manualStep,
    })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}
