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
 * cron's poll order depends on it, as with carrier_polled_at). `parcelId` is the parcel the
 * amount was read from: it is stored only while the order still points at that parcel (the
 * pndParcelId preference: carrier_tracking_id, then pnd_order_id, an empty id counting as none),
 * so a re-book that swapped in another parcel meanwhile is never given the old parcel's amount.
 * Null when nothing was written.
 */
export async function storeCarrierCod(orderId: string, carrierCod: number | null, parcelId: string): Promise<Date | null> {
  if (carrierCod === null) return null
  const checkedAt = new Date()
  const n = await prisma.$executeRaw`UPDATE orders SET carrier_cod = ${carrierCod}, carrier_cod_checked_at = ${checkedAt} WHERE id = ${orderId} AND shop_id IS NULL AND COALESCE(NULLIF(carrier_tracking_id, ''), NULLIF(pnd_order_id, '')) = ${parcelId}`
  return n > 0 ? checkedAt : null
}

/**
 * Forgets the courier amount, after the parcel it was read from has been cancelled (a re-book
 * that then fails must not leave it, or a green line, against a cancelled parcel). Raw SQL on
 * house orders only; updated_at untouched, as storeCarrierCod.
 */
export async function clearCarrierCod(orderId: string): Promise<void> {
  await prisma.$executeRaw`UPDATE orders SET carrier_cod = NULL, carrier_cod_checked_at = NULL WHERE id = ${orderId} AND shop_id IS NULL`
}

/**
 * Reads the courier amount, stores it when a number came back, and says whether it matches
 * (see checkCarrierCod). `reader` and `store` are seams for tests.
 */
export function refreshCarrierCod(
  order: Order,
  reader: (o: Order) => Promise<number | null> = readCarrierCod,
  store: (id: string, n: number) => Promise<Date | null> = (id, n) => storeCarrierCod(id, n, pndParcelId(order) ?? ''),
): Promise<CodCheck> {
  return checkCarrierCod(order, codToCollect(order, order.total), reader, store,
    e => console.warn('[courier-cod] could not store the amount:', String(e)))
}
