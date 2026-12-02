import { requireVendor } from '@/lib/vendor/context'
import { setPriceRule } from '@/lib/vendor/queries'
import { body, notFound } from '@/lib/vendor/http'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ shopId: string }> }

// PATCH { percent }: the shop's price rule over its Daraz prices. Owners only; a manager, a
// packer and a shop of another vendor all get the same "Not found". A banned shop answers 403.
export async function PATCH(req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const shop = await setPriceRule(gate.access, shopId, (await body(req)).percent)
  if (!shop) return notFound()
  if ('error' in shop) return Response.json({ error: shop.error }, { status: shop.status ?? 400 })
  return Response.json(shop)
}
