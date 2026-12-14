import type { Order, OrderItem } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { computeOrderTotal } from '@/lib/order-total'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'
import { codToCollect } from '@/lib/delivery/booking-rules'
import { CHARGE_CHANGED_COMMENT } from '@/lib/delivery/status-log-text'

/**
 * Changes a house order's customer delivery charge (spec section 8): total recalculated
 * (subtotal − discounts + charge), codAmount kept in step only for PARTIAL_COD, and one
 * status-log row in the same transaction. Used by the delivery-charge route and by a
 * new-format booking that carries `customerCharge`. Callers refuse a seller's order first.
 */
export async function applyChargeChange(
  order: Order,
  change: { deliveryCharge: number; reason: string },
  by: string | null,
): Promise<Order & { items: OrderItem[] }> {
  const total = await computeOrderTotal(order, change.deliveryCharge)
  const codAmount = order.paymentMethod === 'PARTIAL_COD' ? codToCollect(order, total) : order.codAmount

  const [updated] = await prisma.$transaction([
    prisma.order.update({
      where: { id: order.id, ...HOUSE_ORDER },
      data:  { deliveryCharge: change.deliveryCharge, total, codAmount },
      include: { items: true },
    }),
    // any-order: the caller refused the order when it has a shop (status logs have no relation)
    prisma.orderStatusLog.create({
      data: {
        orderId:   order.id,
        source:    'ADMIN',
        rawStatus: 'delivery_charge_changed',
        // Fixed wording: the customer and the public track page read this. The reason and who stay in the payload.
        comment:   CHARGE_CHANGED_COMMENT,
        payload:   { by, from: order.deliveryCharge, to: change.deliveryCharge, reason: change.reason, totalFrom: order.total, totalTo: total },
      },
    }),
  ])
  return updated
}
