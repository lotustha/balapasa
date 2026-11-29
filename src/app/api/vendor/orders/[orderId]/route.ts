import { requireVendor } from '@/lib/vendor/context'
import { getOrder } from '@/lib/vendor/queries'
import { notFound } from '@/lib/vendor/http'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request, ctx: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await ctx.params
  const gate = await requireVendor('orders.view')
  if ('error' in gate) return gate.error
  const order = await getOrder(gate.access, orderId)
  return order ? Response.json(order) : notFound()
}
