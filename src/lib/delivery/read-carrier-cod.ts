import type { Order } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getPndOrderDetails } from '@/lib/pickndrop'
import { codToCollect } from '@/lib/delivery/booking-rules'
import { codMatch, parseCarrierAmount, type CodState } from '@/lib/delivery/cod-match'

/**
 * The cash the courier will collect, as the courier reports it now. Only Pick & Drop reports it
 * (get_order_details.cod_amount). Pathao's getParcel and Hello Service's bulk-status calls have no
 * amount we can rely on, so those partners give null. Never throws: a failed read is null.
 */
export async function readCarrierCod(order: Order): Promise<number | null> {
  if (order.shippingProvider !== 'PICKNDROP') return null
  const id = order.pndOrderId ?? order.carrierTrackingId
  if (!id) return null
  try {
    const d = await getPndOrderDetails(id, order.shopId)
    return parseCarrierAmount(d?.cod_amount)
  } catch {
    return null
  }
}

/** Stores an amount that was actually read. Nothing is written for null, so a known amount is never wiped. */
export async function storeCarrierCod(orderId: string, carrierCod: number | null): Promise<Date | null> {
  if (carrierCod === null) return null
  const checkedAt = new Date()
  // any-order: callers hold an order they already checked (house order or seller refusal done)
  await prisma.order.update({ where: { id: orderId }, data: { carrierCod, carrierCodCheckedAt: checkedAt } })
  return checkedAt
}

/** Reads the courier amount (`reader` is a seam for tests), stores it when a number came back, and says whether it matches. */
export async function refreshCarrierCod(order: Order, reader: (o: Order) => Promise<number | null> = readCarrierCod): Promise<{ carrierCod: number | null; expected: number; state: CodState; checkedAt: Date | null }> {
  const cash = order.paymentMethod === 'COD' || order.paymentMethod === 'PARTIAL_COD'
  // Prepaid: nothing is collected, so the courier is not asked.
  const read = cash ? await reader(order) : null
  const checkedAt = await storeCarrierCod(order.id, read)
  // A failed read leaves the stored amount in place; that stored amount is what is compared.
  const carrierCod = read ?? order.carrierCod ?? null
  const expected = codToCollect(order, order.total)
  return {
    carrierCod,
    expected,
    state: !cash ? 'not_needed' : read === null ? 'unknown' : codMatch(order, expected, read),
    checkedAt: checkedAt ?? order.carrierCodCheckedAt ?? null,
  }
}
