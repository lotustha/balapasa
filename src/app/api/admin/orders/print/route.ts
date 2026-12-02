import { NextRequest } from 'next/server'
import { requireRole } from '@/lib/auth'
import { renderPrintDocument } from '@/lib/print/order-documents'
import { prisma } from '@/lib/prisma'
import { HOUSE_ORDER, vendorOrderRefusal } from '@/lib/vendor-orders/house'

export async function POST(req: NextRequest) {
  const auth = await requireRole('STAFF')
  if ('error' in auth) return auth.error

  try {
    const { ids, type = 'shipping' } = await req.json() as { ids: string[]; type?: string }
    if (!ids?.length) return Response.json({ error: 'ids required' }, { status: 400 })
    // A batch that holds a seller's order is refused whole: its papers are the seller's.
    const seller = await prisma.order.findFirst({ where: { id: { in: ids }, NOT: HOUSE_ORDER }, select: { shopId: true } })
    const refused = vendorOrderRefusal(seller)
    if (refused) return refused

    const html = await renderPrintDocument(ids, type)
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}
