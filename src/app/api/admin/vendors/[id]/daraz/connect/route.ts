import { requireRole } from '@/lib/auth'
import { startConnect } from '@/lib/vendor/daraz-connect'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// POST { shopId? }: staff start "Connect Daraz" for one of this seller's shops, or "Add a shop from
// Daraz" with no shopId, on the seller's behalf. The seller logs in to Daraz (on this device, or
// with staff beside them); the return comes back to this vendor's admin page.
export async function POST(req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  const raw = await req.json().catch(() => ({})) as { shopId?: unknown }
  const shopId = typeof raw.shopId === 'string' && raw.shopId ? raw.shopId : null
  const r = await startConnect({ vendorId: id, shopId, actorId: guard.user.sub, byStaff: true })
  return r.ok ? Response.json({ url: r.url }) : Response.json({ error: r.error }, { status: r.status })
}
