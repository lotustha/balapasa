import type { Order, OrderItem } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { computeOrderTotal } from '@/lib/order-total'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'
import { chargeFields, type ChargeFields } from '@/lib/delivery/booking-rules'
import { CHARGE_CHANGED_COMMENT } from '@/lib/delivery/status-log-text'

/** A customer-charge change worked out but not written: the order's new money fields and its status-log row. */
export interface ChargePlan {
  fields: ChargeFields
  log: {
    orderId:   string
    source:    'ADMIN'
    rawStatus: 'delivery_charge_changed'
    comment:   string
    payload:   { by: string | null; from: number; to: number; reason: string; totalFrom: number; totalTo: number }
  }
}

/**
 * Works out a change of a house order's customer delivery charge (spec section 8): total
 * recalculated (subtotal − discounts + charge), codAmount kept in step only for PARTIAL_COD,
 * and the status-log row. Reads gift-card redemptions; writes nothing.
 */
export async function planChargeChange(
  order: Order,
  change: { deliveryCharge: number; reason: string },
  by: string | null,
): Promise<ChargePlan> {
  const total = await computeOrderTotal(order, change.deliveryCharge)
  return {
    fields: chargeFields(order, change.deliveryCharge, total),
    log: {
      orderId:   order.id,
      source:    'ADMIN',
      rawStatus: 'delivery_charge_changed',
      // Fixed wording: the customer and the public track page read this. The reason and who stay in the payload.
      comment:   CHARGE_CHANGED_COMMENT,
      payload:   { by, from: order.deliveryCharge, to: change.deliveryCharge, reason: change.reason, totalFrom: order.total, totalTo: total },
    },
  }
}

/** The status-log write of a plan, for a `$transaction([...])` beside the order's own update. */
export function chargeLogWrite(plan: ChargePlan) {
  // any-order: callers refuse a seller's order before planning (status logs have no relation)
  return prisma.orderStatusLog.create({ data: plan.log })
}

/**
 * The delivery-charge route's change: the order's money fields and the status-log row in one
 * transaction. Callers refuse a seller's order first.
 */
export async function applyChargeChange(
  order: Order,
  change: { deliveryCharge: number; reason: string },
  by: string | null,
): Promise<Order & { items: OrderItem[] }> {
  const plan = await planChargeChange(order, change, by)
  const [updated] = await prisma.$transaction([
    prisma.order.update({
      where: { id: order.id, ...HOUSE_ORDER },
      data:  plan.fields,
      include: { items: true },
    }),
    chargeLogWrite(plan),
  ])
  return updated
}
