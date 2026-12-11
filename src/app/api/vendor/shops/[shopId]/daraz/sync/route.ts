import { requireVendor } from '@/lib/vendor/context'
import { forbidden, notFound } from '@/lib/vendor/http'
import { requestShopSync, shopSyncNowState } from '@/lib/vendor/catalog-run'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ shopId: string }> }

// GET: { refusal, nextAt } for the shop's "Sync with Daraz now" button. Anyone who sees the shop.
export async function GET(_req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  if (!gate.access.can('orders.view', shopId)) return notFound()
  const state = await shopSyncNowState(shopId, gate.access.vendorId)
  return state ? Response.json(state) : notFound()
}

// POST: start a sync of this shop's Daraz catalog now. Owners only (daraz.connect), once an hour.
// 409 with the reason when the shop cannot sync, 429 with nextAt inside the hour.
export async function POST(_req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  if (!gate.access.can('orders.view', shopId)) return notFound()
  if (!gate.access.can('daraz.connect', shopId)) return forbidden()
  const r = await requestShopSync(shopId, { vendorId: gate.access.vendorId })
  if (r.ok) return Response.json({ started: true, nextAt: r.nextAt })
  return Response.json({ error: r.error, nextAt: r.nextAt ?? null }, { status: r.status })
}
