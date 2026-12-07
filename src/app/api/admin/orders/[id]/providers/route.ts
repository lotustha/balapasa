import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { aggregateOrderPackage } from '@/lib/order-package'
import { exceeds, summarize, type Pkg } from '@/lib/carrier-limits'
import { vendorOrderRefusal } from '@/lib/vendor-orders/house'
import { providers } from '@/lib/delivery/registry'
import type { ParcelLimits } from '@/lib/delivery/types'

type Ctx = { params: Promise<{ id: string }> }

// Per-provider availability for the admin order-assignment UI: whether the
// provider is enabled and whether THIS order's parcel fits its limits. One entry
// per partner in the delivery registry that has parcel limits, keyed by its key.
export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireRole('ADMIN')
  if ('error' in auth) return auth.error

  const { id } = await ctx.params

  // any-order: reads the shop to refuse a seller's order: it is never booked on the platform's courier
  const order = await prisma.order.findUnique({ where: { id }, select: { id: true, shopId: true } })
  if (!order) return Response.json({ error: 'Order not found' }, { status: 404 })
  const refused = vendorOrderRefusal(order)
  if (refused) return refused

  const pkg = await aggregateOrderPackage(id)

  const build = (label: string, active: boolean, limits: ParcelLimits, pkg: Pkg) => {
    const over = summarize(pkg, limits)
    const withinLimits = !exceeds(pkg, limits).any
    return {
      active,
      withinLimits,
      reason: withinLimits ? null : `Package ${over} for ${label}`,
      limits,
      pkg,
    }
  }

  const entries = await Promise.all(providers.map(async p => {
    if (!p.limits) return null
    const [active, limits] = await Promise.all([p.isActive(), p.limits()])
    return [p.key, build(p.label, active, limits, pkg)] as const
  }))

  return Response.json(Object.fromEntries(entries.filter(e => e !== null)))
}
