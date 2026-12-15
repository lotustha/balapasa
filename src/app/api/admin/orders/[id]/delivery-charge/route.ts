import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { vendorOrderRefusal } from '@/lib/vendor-orders/house'
import { parseChargeChange } from '@/lib/delivery/booking-rules'
import { applyChargeChange } from '@/lib/delivery/charge-change'
import { isBooked } from '@/lib/delivery/cod-match'
import { refreshCarrierCod } from '@/lib/delivery/read-carrier-cod'

type Ctx = { params: Promise<{ id: string }> }

// POST { deliveryCharge, reason } — "Change customer's delivery charge" (spec section 8).
// The customer's charge is fixed when the order is placed and booking never changes it;
// this is the one explicit way staff change it. It recalculates total and codAmount the
// way assign-delivery does (subtotal − discounts + charge; codAmount kept in step only
// for PARTIAL_COD) and writes a status-log line. Same role as assign-delivery: the
// middleware lets STAFF through on /api/admin/orders/*.
export async function POST(req: NextRequest, ctx: Ctx) {
  const auth = await requireRole('STAFF')
  if ('error' in auth) return auth.error
  const { id } = await ctx.params
  try {
    const parsed = parseChargeChange(await req.json().catch(() => null))
    if ('error' in parsed) return Response.json({ error: parsed.error }, { status: 400 })

    // any-order: a seller's order is refused just below; its charge is the seller's
    const order = await prisma.order.findUnique({ where: { id } })
    if (!order) return Response.json({ error: 'Order not found' }, { status: 404 })
    const refused = vendorOrderRefusal(order)
    if (refused) return refused

    const updated = await applyChargeChange(order, parsed, auth.user.name ?? auth.user.email ?? null)

    // Booked parcel: ask the courier what cash it will collect now. A failed read never blocks the save.
    let codCheck: { carrierCod: number | null; expected: number; state: string } | undefined
    let shown = updated
    if (isBooked(updated)) {
      try {
        const { carrierCod, expected, state, checkedAt } = await refreshCarrierCod(updated)
        codCheck = { carrierCod, expected, state }
        shown = { ...updated, carrierCod, carrierCodCheckedAt: checkedAt }
      } catch (e) {
        console.warn('[delivery-charge] courier cash check failed:', String(e))
      }
    }

    return Response.json({
      ok: true,
      order: { ...shown, createdAt: updated.createdAt.toISOString(), updatedAt: updated.updatedAt.toISOString() },
      ...(codCheck ? { codCheck } : {}),
    })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}
