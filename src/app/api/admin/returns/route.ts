import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/auth'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'

const VALID_STATUS = new Set(['REQUESTED', 'APPROVED', 'REJECTED', 'RECEIVED', 'REFUNDED', 'CANCELLED_BY_CUSTOMER'])

export async function GET(req: NextRequest) {
  const user = await getCurrentUser()
  if (!user || user.role !== 'ADMIN') return Response.json({ error: 'Forbidden' }, { status: 403 })

  const statusParam = req.nextUrl.searchParams.get('status')
  const byStatus = statusParam && VALID_STATUS.has(statusParam) ? { status: statusParam as never } : {}
  // A return on a seller's order is the seller's and the admin's vendor tools' business, not
  // this list's: its requests are left out of the list and the counts.
  const sellerOrders = await prisma.order.findMany({ where: { NOT: HOUSE_ORDER }, select: { id: true } })
  const notSeller = { orderId: { notIn: sellerOrders.map(o => o.id) } }
  const where = { ...byStatus, ...notSeller }

  const [items, counts] = await Promise.all([
    prisma.returnRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take:    100,
      include: {
        items: { select: { id: true, quantity: true, lineRefundAmount: true } },
      },
    }),
    prisma.returnRequest.groupBy({
      by:     ['status'],
      where:  notSeller,
      _count: { _all: true },
    }),
  ])

  // Hydrate order + customer info in one go (no Prisma relation on
  // ReturnRequest.orderId yet, so we join in app code).
  const orderIds = [...new Set(items.map(r => r.orderId))]
  const orders = orderIds.length
    ? await prisma.order.findMany({
        where:  { id: { in: orderIds }, ...HOUSE_ORDER },
        select: { id: true, orderCode: true, name: true, total: true, paymentMethod: true, paymentStatus: true, createdAt: true },
      })
    : []
  const byId = new Map(orders.map(o => [o.id, o]))

  const enriched = items.map(r => ({
    ...r,
    createdAt:  r.createdAt.toISOString(),
    updatedAt:  r.updatedAt.toISOString(),
    refundedAt: r.refundedAt?.toISOString() ?? null,
    approvedAt: r.approvedAt?.toISOString() ?? null,
    receivedAt: r.receivedAt?.toISOString() ?? null,
    rejectedAt: r.rejectedAt?.toISOString() ?? null,
    order:      byId.get(r.orderId) ? {
      ...byId.get(r.orderId)!,
      createdAt: byId.get(r.orderId)!.createdAt.toISOString(),
    } : null,
  }))

  const countByStatus: Record<string, number> = {}
  for (const c of counts) countByStatus[c.status] = c._count._all

  return Response.json({ items: enriched, countByStatus })
}
