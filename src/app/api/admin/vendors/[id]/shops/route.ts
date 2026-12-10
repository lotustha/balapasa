import { requireRole } from '@/lib/auth'
import { addShopForVendor } from '@/lib/vendor/admin-register'
import { body } from '@/lib/vendor/http'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// POST { name, phone?, pickupAddress? } → 201 { id, slug, name }. The admin adds a shop to a seller, made
// as the seller's own "Add shop" makes it. Refused while the seller is banned (409).
export async function POST(req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  const result = await addShopForVendor(id, await body(req))
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status })
  return Response.json(result.data, { status: 201 })
}
