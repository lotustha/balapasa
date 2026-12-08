import { requireVendor } from '@/lib/vendor/context'
import { setPriceRule } from '@/lib/vendor/queries'
import { body, notFound } from '@/lib/vendor/http'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ shopId: string }> }

// PATCH { mode: 'SAME' | 'PERCENT' | 'AMOUNT', value }: the shop's price rule against its Daraz prices (a
// negative value is below Daraz). The older { percent } is still read. Owners only; a manager, a packer and a
// shop of another vendor all get the same "Not found". A banned shop answers 403. The answer is the shop, with
// `repriced`: how many products follow the rule and have a stored Daraz price, and how many changed price now.
export async function PATCH(req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const { mode, value, percent } = await body(req)
  const shop = await setPriceRule(gate.access, shopId, { mode, value, percent })
  if (!shop) return notFound()
  if ('error' in shop) return Response.json({ error: shop.error }, { status: shop.status ?? 400 })
  return Response.json(shop)
}
