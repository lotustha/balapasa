import { requireRole } from '@/lib/auth'
import { requestShopSync, shopSyncNowState } from '@/lib/vendor/catalog-run'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string; shopId: string }> }

// GET: { refusal, nextAt } for one of this vendor's shops.
export async function GET(_req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { id, shopId } = await ctx.params
  const state = await shopSyncNowState(shopId, id)
  return state ? Response.json(state) : Response.json({ error: 'Not found' }, { status: 404 })
}

// POST: sync this shop's Daraz catalog now. The same gate and hourly limit as the seller's button.
export async function POST(_req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { id, shopId } = await ctx.params
  const r = await requestShopSync(shopId, { vendorId: id })
  if (r.ok) return Response.json({ started: true, nextAt: r.nextAt })
  return Response.json({ error: r.error, nextAt: r.nextAt ?? null }, { status: r.status })
}
