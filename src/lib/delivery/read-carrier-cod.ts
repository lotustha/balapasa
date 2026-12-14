import type { Order } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getPndOrderDetails } from '@/lib/pickndrop'
import { codToCollect } from '@/lib/delivery/booking-rules'
import { checkCarrierCod, parseCarrierAmount, pndParcelId, type CodCheck } from '@/lib/delivery/cod-match'

/**
 * The cash the courier will collect, as the courier reports it now. Only Pick & Drop reports it
 * (get_order_details.cod_amount). Pathao's getParcel and Hello Service's bulk-status calls have no
 * amount we can rely on, so those partners give null. Never throws: a failed read is null.
 */
export async function readCarrierCod(order: Order): Promise<number | null> {
  if (order.shippingProvider !== 'PICKNDROP') return null
  const id = pndParcelId(order)
  if (!id) return null
  try {
    const d = await getPndOrderDetails(id, order.shopId)
    return parseCarrierAmount(d?.cod_amount)
  } catch {
    return null
  }
}

/**
 * Stores an amount that was actually read, and when. Nothing is written for null, so a known
 * amount is never wiped. Raw SQL on house orders only, so updated_at is left alone (the delivery
 * cron's poll order depends on it, as with carrier_polled_at).
 */
export async function storeCarrierCod(orderId: string, carrierCod: number | null): Promise<Date | null> {
  if (carrierCod === null) return null
  const checkedAt = new Date()
  await prisma.$executeRaw`UPDATE orders SET carrier_cod = ${carrierCod}, carrier_cod_checked_at = ${checkedAt} WHERE id = ${orderId} AND shop_id IS NULL`
  return checkedAt
}

/**
 * Reads the courier amount, stores it when a number came back, and says whether it matches
 * (see checkCarrierCod). `reader` and `store` are seams for tests.
 */
export function refreshCarrierCod(
  order: Order,
  reader: (o: Order) => Promise<number | null> = readCarrierCod,
  store: (id: string, n: number) => Promise<Date | null> = storeCarrierCod,
): Promise<CodCheck> {
  return checkCarrierCod(order, codToCollect(order, order.total), reader, store,
    e => console.warn('[courier-cod] could not store the amount:', String(e)))
}
