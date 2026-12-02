import { requireVendor } from '@/lib/vendor/context'
import { body, notFound } from '@/lib/vendor/http'
import { clearShipment, siteOrderShop } from '@/lib/vendor/site-orders'
import { setShipment } from '@/lib/vendor-orders/actions'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ orderId: string }> }

// POST { carrier, carrierName?, trackingId }: a hand-entered shipment (siteorders.fulfil), in
// ACCEPTED or PACKED. It replaces an earlier hand-entered one. There is no link field.
export async function POST(req: Request, ctx: Ctx) {
  const { orderId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const { access, user } = gate
  if (access.isPlatform) return notFound()
  if (!(await siteOrderShop(access, orderId))) return notFound()
  const input = await body(req)
  const result = await setShipment(orderId, {
    carrier: typeof input.carrier === 'string' ? input.carrier : '',
    carrierName: typeof input.carrierName === 'string' ? input.carrierName : undefined,
    trackingId: typeof input.trackingId === 'string' ? input.trackingId : '',
  }, { profileId: user.sub, shopIds: access.shopsWith('siteorders.fulfil') })
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status })
  return Response.json({ ok: true })
}

// DELETE: removes the hand-entered shipment before hand-over.
export async function DELETE(_req: Request, ctx: Ctx) {
  const { orderId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  if (gate.access.isPlatform) return notFound()
  const result = await clearShipment(gate.access, orderId)
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status })
  return Response.json({ ok: true })
}
