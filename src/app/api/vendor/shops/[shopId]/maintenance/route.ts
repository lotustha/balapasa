import { requireVendor } from '@/lib/vendor/context'
import { getStoreStatus, setMaintenance } from '@/lib/vendor/store-status'
import { body, notFound } from '@/lib/vendor/http'

// A shop's short maintenance, switched by its manager or its vendor's owner. Another vendor's
// shop answers "not found"; the 72 hours in 7 days and the hold check are in store-status.ts.
// Nothing here rebuilds the storefront, so a switch cannot be used to flush the store's cache:
// lists catch up within their window, and the order gate, the store page and the cart are exact.
export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ shopId: string }> }

// PUT { on: boolean }
export async function PUT(req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const input = await body(req)
  if (typeof input.on !== 'boolean') return Response.json({ error: 'on must be true or false' }, { status: 400 })
  const result = await setMaintenance(gate.access, shopId, input.on, gate.user.sub, new Date())
  if (!result.ok) return result.status === 404 ? notFound() : Response.json({ error: result.error }, { status: result.status })
  return Response.json(await getStoreStatus(gate.access, shopId))
}
