import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { aggregateOrderPackage } from '@/lib/order-package'
import { exceeds, summarize, type Pkg } from '@/lib/carrier-limits'
import { vendorOrderRefusal } from '@/lib/vendor-orders/house'
import { providers } from '@/lib/delivery/registry'
import type { ParcelLimits } from '@/lib/delivery/types'
import { getHelloServiceConfig } from '@/lib/logistics-config'
import { hsnCharge } from '@/lib/delivery/hsn-charge'
import { HSN_NO_SHOP_MESSAGE } from '@/lib/delivery/hsn-booking'
import { asDestination } from '@/lib/delivery/booking-rules'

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

  return Response.json({ ...Object.fromEntries(entries.filter(e => e !== null)), HELLOSERVICE: await helloServiceEntry(id, pkg.weightKg) })
}

// Hello Service has no parcel limits of its own beyond 25 kg, so it is reported here: whether it
// is on, whether a pickup shop is set (booking needs one), the city its address resolved to and
// the charge that city and this parcel's weight give.
async function helloServiceEntry(orderId: string, weightKg: number) {
  const cfg = await getHelloServiceConfig(null)
  // any-order: the caller refused an order with a shop above; this only reads its saved destination
  const row = await prisma.order.findUnique({ where: { id: orderId }, select: { deliveryDest: true, quotedCharge: true, shippingProvider: true } })
  const saved = asDestination(row?.deliveryDest)?.hsn ?? null
  const city = saved ? await prisma.hsnCity.findUnique({ where: { id: saved.cityId }, select: { id: true, name: true, inValley: true, isActive: true } }) : null
  const usable = city && city.isActive ? city : null
  const rate = usable ? (usable.inValley ? cfg.valleyRate : cfg.outsideRate) : null
  const charge = rate === null ? null : hsnCharge(rate, weightKg)
  const hasShop = cfg.shopId !== null
  const withinLimits = hsnCharge(cfg.valleyRate, weightKg) !== null
  return {
    active:       cfg.isActive,
    hasShop,
    shopMessage:  hasShop ? null : HSN_NO_SHOP_MESSAGE,
    withinLimits,
    reason:       withinLimits ? null : 'Package is over 25 kg for Hello Service',
    city:         usable ? { id: usable.id, name: usable.name, inValley: usable.inValley } : null,
    valleyRate:   cfg.valleyRate,
    outsideRate:  cfg.outsideRate,
    rate,
    charge,
    quotedCharge: row?.quotedCharge ?? null,
    weightKg,
    etaText:      cfg.etaText,
  }
}
