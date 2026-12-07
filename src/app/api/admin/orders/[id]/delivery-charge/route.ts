import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { computeOrderTotal } from '@/lib/order-total'
import { HOUSE_ORDER, vendorOrderRefusal } from '@/lib/vendor-orders/house'
import { codToCollect, parseChargeChange } from '@/lib/delivery/booking-rules'
import { CHARGE_CHANGED_COMMENT } from '@/lib/delivery/status-log-text'

type Ctx = { params: Promise<{ id: string }> }

// POST { deliveryCharge, reason } — "Change customer's delivery charge" (spec section 8).
// The customer's charge is fixed when the order is placed and booking never changes it;
// this is the one explicit way staff change it. It recalculates total and codAmount the
// way assign-delivery does (subtotal − discounts + charge; codAmount kept in step only
// for PARTIAL_COD) and writes a status-log line. Same role as assign-delivery: the
// middleware lets STAFF through on /api/admin/orders/*.
export async function POST(req: NextRequest, ctx: Ctx) {
  const auth = await requireRole('STAFF')
  if ('error' in auth) return auth.error
  const { id } = await ctx.params
  try {
    const parsed = parseChargeChange(await req.json().catch(() => null))
    if ('error' in parsed) return Response.json({ error: parsed.error }, { status: 400 })

    // any-order: a seller's order is refused just below; its charge is the seller's
    const order = await prisma.order.findUnique({ where: { id } })
    if (!order) return Response.json({ error: 'Order not found' }, { status: 404 })
    const refused = vendorOrderRefusal(order)
    if (refused) return refused

    const total = await computeOrderTotal(order, parsed.deliveryCharge)
    const codAmount = order.paymentMethod === 'PARTIAL_COD' ? codToCollect(order, total) : order.codAmount

    const [updated] = await prisma.$transaction([
      prisma.order.update({
        where: { id, ...HOUSE_ORDER },
        data:  { deliveryCharge: parsed.deliveryCharge, total, codAmount },
        include: { items: true },
      }),
      // any-order: the order was refused above when it has a shop (status logs have no relation)
      prisma.orderStatusLog.create({
        data: {
          orderId:   id,
          source:    'ADMIN',
          rawStatus: 'delivery_charge_changed',
          // Fixed wording: the customer and the public track page read this. The reason and who stay in the payload.
          comment:   CHARGE_CHANGED_COMMENT,
          payload:   { by: auth.user.name ?? auth.user.email ?? null, from: order.deliveryCharge, to: parsed.deliveryCharge, reason: parsed.reason, totalFrom: order.total, totalTo: total },
        },
      }),
    ])

    return Response.json({
      ok: true,
      order: { ...updated, createdAt: updated.createdAt.toISOString(), updatedAt: updated.updatedAt.toISOString() },
    })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}
