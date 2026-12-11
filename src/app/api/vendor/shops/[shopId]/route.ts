import { sellerConnectOpen } from '@/lib/vendor/daraz-connect'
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
  return shop ? Response.json({ ...shop, connectOpen: await sellerConnectOpen() }) : notFound()
}

// PATCH { name?, phone?, pickupAddress? } edits details; { status: 'ACTIVE' | 'PAUSED' } pauses or resumes.
// A banned shop answers 403 with the ban sentence, here and in DELETE: it is view-only to its vendor.
// A `logo` sent here is ignored: the appearance route (./appearance) is the only writer of a shop's pictures.
export async function PATCH(req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const input = await body(req)

  if (input.status !== undefined) {
    if (input.status !== 'ACTIVE' && input.status !== 'PAUSED') return Response.json({ error: 'status must be ACTIVE or PAUSED' }, { status: 400 })
    const shop = await setShopStatus(gate.access, shopId, input.status)
    if (!shop) return notFound()
    if ('error' in shop) return Response.json({ error: shop.error }, { status: shop.status ?? 400 })
    return Response.json(shop)
  }
  const shop = await updateShop(gate.access, shopId, input)
  if (!shop) return notFound()
  if ('error' in shop) return Response.json({ error: shop.error }, { status: shop.status ?? 400 })
  return Response.json(shop)
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const result = await removeShop(gate.access, shopId)
  if (!result) return notFound()
  if ('error' in result) return Response.json({ error: result.error }, { status: result.status ?? 409 })
  return Response.json(result)
}
