import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { getHelloServiceConfig } from '@/lib/logistics-config'
import { hsnGetComments } from '@/lib/helloservice'
import { HOUSE_ORDER, vendorOrderRefusal } from '@/lib/vendor-orders/house'

type Ctx = { params: Promise<{ id: string }> }

// GET: Hello Service's staff comments on this order's parcel, newest first, read live from
// their API with the house account's keys. Same role as the rest of /api/admin/orders/*.
export async function GET(_req: NextRequest, ctx: Ctx) {
  const auth = await requireRole('STAFF')
  if ('error' in auth) return auth.error
  const { id } = await ctx.params

  // any-order: reads the shop only, to refuse a seller's order before the filter below
  const head = await prisma.order.findUnique({ where: { id }, select: { shopId: true } })
  if (!head) return Response.json({ error: 'Order not found' }, { status: 404 })
  const refused = vendorOrderRefusal(head)
  if (refused) return refused

  const order = await prisma.order.findFirst({
    where:  { id, ...HOUSE_ORDER },
    select: { carrierTrackingId: true, shippingProvider: true },
  })
  if (!order?.carrierTrackingId || order.shippingProvider !== 'HELLOSERVICE') {
    return Response.json({ error: 'This order is not booked with Hello Service' }, { status: 400 })
  }
  const cfg = await getHelloServiceConfig(null)
  if (!cfg.isActive) return Response.json({ error: 'Hello Service is not set up' }, { status: 400 })

  try {
    return Response.json({ trackingId: order.carrierTrackingId, comments: await hsnGetComments(cfg, order.carrierTrackingId) })
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }
}
