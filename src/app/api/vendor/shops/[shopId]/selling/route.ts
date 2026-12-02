import { requireVendor } from '@/lib/vendor/context'
import { body, notFound } from '@/lib/vendor/http'
import { getSelling, setSelling, startSelling, stopSelling } from '@/lib/vendor/queries'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ shopId: string }> }

// The shop's selling setup. Never for a platform shop: those sell through the store's own checkout.

export async function GET(_req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  if (gate.access.isPlatform) return notFound()
  const setup = await getSelling(gate.access, shopId)
  return setup ? Response.json(setup) : notFound()
}

// PATCH { pickupAddress?, phone?, pickupDistrict?, deliversTo, deliveryLocal, deliveryElsewhere?, freeDeliveryOver?, excluded? }
export async function PATCH(req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  if (gate.access.isPlatform) return notFound()
  const result = await setSelling(gate.access, shopId, await body(req))
  if (!result) return notFound()
  if ('error' in result) return Response.json({ error: result.error }, { status: result.status ?? 400 })
  return Response.json(result)
}

// POST { action: 'start' | 'stop' }. Start is the owner's, only when the setup is complete.
export async function POST(req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  if (gate.access.isPlatform) return notFound()
  const input = await body(req)
  if (input.action !== 'start' && input.action !== 'stop') return Response.json({ error: "action must be 'start' or 'stop'" }, { status: 400 })
  const result = input.action === 'start' ? await startSelling(gate.access, shopId) : await stopSelling(gate.access, shopId)
  if (!result) return notFound()
  if ('error' in result) return Response.json({ error: result.error }, { status: result.status ?? 409 })
  return Response.json(result)
}
