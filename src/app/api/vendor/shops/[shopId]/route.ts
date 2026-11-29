import { requireVendor } from '@/lib/vendor/context'
import { getShop, removeShop, setShopStatus, updateShop } from '@/lib/vendor/queries'
import { body, notFound } from '@/lib/vendor/http'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ shopId: string }> }

export async function GET(_req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const shop = await getShop(gate.access, shopId)
  return shop ? Response.json(shop) : notFound()
}

// PATCH { name?, phone?, pickupAddress?, logo? } edits details; { status: 'ACTIVE' | 'PAUSED' } pauses or resumes.
export async function PATCH(req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const input = await body(req)

  if (input.status !== undefined) {
    if (input.status !== 'ACTIVE' && input.status !== 'PAUSED') return Response.json({ error: 'status must be ACTIVE or PAUSED' }, { status: 400 })
    const shop = await setShopStatus(gate.access, shopId, input.status)
    return shop ? Response.json(shop) : notFound()
  }
  const shop = await updateShop(gate.access, shopId, input)
  if (!shop) return notFound()
  if ('error' in shop) return Response.json({ error: shop.error }, { status: 400 })
  return Response.json(shop)
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const result = await removeShop(gate.access, shopId)
  if (!result) return notFound()
  if ('error' in result) return Response.json({ error: result.error }, { status: 409 })
  return Response.json(result)
}
