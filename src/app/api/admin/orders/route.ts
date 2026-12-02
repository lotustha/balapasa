import { prisma } from '@/lib/prisma'
import { NextRequest } from 'next/server'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl
  const limit  = parseInt(searchParams.get('limit') ?? '200', 10)
  const status = searchParams.get('status')
  try {
    const where: Record<string, unknown> = {}
    if (status) where.status = status
    // House orders only: a seller's orders are read under Vendors, Orders.
    const orders = await prisma.order.findMany({
      where: { ...where, ...HOUSE_ORDER },
      include: { items: true },
      orderBy: { createdAt: 'desc' },
      take: limit,
    })
    return Response.json({ orders: orders.map(o => ({ ...o, createdAt: o.createdAt.toISOString(), updatedAt: o.updatedAt.toISOString() })) })
  } catch {
    return Response.json({ orders: [] })
  }
}
