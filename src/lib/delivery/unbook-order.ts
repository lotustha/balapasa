// Writes a house order as having no booking (rebook.ts unbookedWrite): what Cancel delivery does,
// and what a re-book does once the old parcel is really cancelled. Then the shop's day count is
// settled, as the order is back to PENDING. Throws on a database error.
import { prisma } from '@/lib/prisma'
import { settleOrderCount } from '@/lib/catalog/shop-day'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'
import { unbookedWrite } from './rebook'

export async function writeUnbooked(order: { id: string; notes: string | null }) {
  const updated = await prisma.order.update({
    where:   { id: order.id, ...HOUSE_ORDER },
    data:    unbookedWrite(order.notes),
    include: { items: true },
  })
  // Back to PENDING: unless it is paid, the order no longer counts for its shop's day.
  await settleOrderCount(updated.id)
  return updated
}
