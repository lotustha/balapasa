import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { projectOrderDetail, projectVendorOrderPublic } from '../route'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'

// /api/track/<code> — single order detail by orderCode (or cuid prefix
// fallback). Used by the polling client on the /track-order detail view.

export async function GET(_req: NextRequest, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params
  const upper = code.toUpperCase()

  // A seller's order is found only by its exact code (the id prefix looks among house orders
  // only) and is answered without its id or its customer.
  // any-order: the exact code may name a seller's order, answered by the public projection below
  const byCode = await prisma.order.findFirst({ where: { orderCode: upper } })
  const order  = byCode
    ?? await prisma.order.findFirst({ where: { ...HOUSE_ORDER, id: { startsWith: code.toLowerCase() } } })
  if (!order) return Response.json({ error: 'Order not found' }, { status: 404 })

  const detail = order.shopId != null ? await projectVendorOrderPublic(order.id) : await projectOrderDetail(order.id)
  if (!detail) return Response.json({ error: 'Order not found' }, { status: 404 })

  // Always-fresh: webhook events may have advanced state seconds ago.
  return Response.json(detail, { headers: { 'Cache-Control': 'no-store' } })
}
