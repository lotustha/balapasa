import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { vendorOrderRefusal } from '@/lib/vendor-orders/house'
import { refreshCarrierCod } from '@/lib/delivery/read-carrier-cod'

type Ctx = { params: Promise<{ id: string }> }

// POST (no body) — asks the courier what cash it will collect for this order, stores the
// amount when one comes back, and says whether it matches what the order needs collected.
// A failed read answers state "unknown" and keeps the stored amount. Same role as the
// delivery-charge route; a seller's order is refused the same way.
export async function POST(_req: NextRequest, ctx: Ctx) {
  const auth = await requireRole('STAFF')
  if ('error' in auth) return auth.error
  const { id } = await ctx.params
  try {
    // any-order: a seller's order is refused just below
    const order = await prisma.order.findUnique({ where: { id } })
    if (!order) return Response.json({ error: 'Order not found' }, { status: 404 })
    const refused = vendorOrderRefusal(order)
    if (refused) return refused

    const r = await refreshCarrierCod(order)
    return Response.json({
      ok: true,
      carrierCod: r.carrierCod,
      expected:   r.expected,
      state:      r.state,
      checkedAt:  r.checkedAt?.toISOString() ?? null,
    })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}
