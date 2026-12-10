import { requireVendor } from '@/lib/vendor/context'
import { disconnectShop } from '@/lib/vendor/daraz-connect'
import { getShop } from '@/lib/vendor/queries'
import { notFound } from '@/lib/vendor/http'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ shopId: string }> }

// DELETE disconnects the shop from Daraz: its tokens are deleted and its orders stop being copied.
// Connecting (and reconnecting) is /api/daraz/connect?shopId=, a page navigation to Daraz.
export async function DELETE(_req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor('daraz.connect', shopId)
  if ('error' in gate) return gate.error
  const done = await disconnectShop(gate.access, shopId)
  if ('error' in done) return Response.json({ error: done.error }, { status: done.status })
  const shop = await getShop(gate.access, shopId)
  return shop ? Response.json(shop) : notFound()
}
