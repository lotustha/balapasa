import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { fetchCarrierStatus } from '@/lib/tracking'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'
import { projectVendorOrderPublic } from '@/app/api/track/route'
import { withoutShopOnlyFields } from '@/lib/delivery/public-order'

// The looser lookups (part of an id, part of a phone) look among house orders only. A seller's
// order is found by its exact order code alone, and when a phone is sent with it, only when the
// whole number matches; it is answered without its id or its customer.

export async function GET(req: NextRequest) {
  const id    = req.nextUrl.searchParams.get('id')?.trim()    ?? ''
  const phone = req.nextUrl.searchParams.get('phone')?.trim() ?? ''

  if (!id && !phone) return Response.json({ error: 'Order ID or phone required' }, { status: 400 })

  try {
    let order = null

    if (id) {
      order = await prisma.order.findFirst({
        where: phone
          ? {
              ...HOUSE_ORDER,
              phone: { contains: digitsOnly(phone) },
              OR: [
                { id:            { contains: id, mode: 'insensitive' } },
                { pathaoOrderId: { contains: id, mode: 'insensitive' } },
              ],
            }
          : {
              ...HOUSE_ORDER,
              OR: [
                { id:            { contains: id, mode: 'insensitive' } },
                { pathaoOrderId: { contains: id, mode: 'insensitive' } },
              ],
            },
        include: { items: true },
        orderBy: { createdAt: 'desc' },
      })
      if (!order) {
        // any-order: a seller's order, by its exact code only
        const seller = await prisma.order.findFirst({
          where:  { NOT: HOUSE_ORDER, orderCode: id.toUpperCase() },
          select: { id: true, phone: true, status: true, shopId: true },
        })
        if (seller && (!phone || digitsOnly(seller.phone) === digitsOnly(phone))) {
          const detail = await projectVendorOrderPublic(seller.id)
          if (detail) {
            const carrier = await fetchCarrierStatus(seller.id, {
              shippingProvider: null, pathaoHash: null, pathaoOrderId: null, trackingUrl: null,
              internalStatus: seller.status, shopId: seller.shopId,
            })
            return Response.json({ order: detail, carrier })
          }
        }
      }
    } else {
      // Phone-only lookup → most recent order
      order = await prisma.order.findFirst({
        where:   { ...HOUSE_ORDER, phone: { contains: digitsOnly(phone) } },
        include: { items: true },
        orderBy: { createdAt: 'desc' },
      })
    }

    if (!order) return Response.json({ error: 'Order not found' }, { status: 404 })

    const carrier = await fetchCarrierStatus(order.id, {
      shippingProvider:           (order as { shippingProvider?: string | null }).shippingProvider ?? null,
      pathaoHash:                 order.pathaoHash ?? null,
      pathaoOrderId:              order.pathaoOrderId ?? null,
      trackingUrl:                order.trackingUrl ?? null,
      internalStatus:             order.status,
      shippingProviderTrackingId: order.pathaoOrderId ?? null,
      carrierTrackingId:          order.carrierTrackingId ?? null,
    })

    // No login here: the buyer of a "someone else" order, the resolved destination and what the
    // partner charges the shop never leave with the row.
    return Response.json({ order: withoutShopOnlyFields(order), carrier })
  } catch (e) {
    console.error('[track] DB error:', e)
    return Response.json({ error: 'DB unavailable' }, { status: 503 })
  }
}

function digitsOnly(s: string) {
  return s.replace(/\D/g, '')
}
