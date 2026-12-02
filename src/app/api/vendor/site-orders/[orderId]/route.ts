import { requireVendor } from '@/lib/vendor/context'
import { body, forbidden, notFound } from '@/lib/vendor/http'
import { actorOf, getSiteOrder, siteOrderShop, SELLER_ACTIONS } from '@/lib/vendor/site-orders'
import { actOnVendorOrder, markDarazStock } from '@/lib/vendor-orders/actions'
import type { Action } from '@/lib/vendor-orders/lifecycle'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ orderId: string }> }

export async function GET(_req: Request, ctx: Ctx) {
  const { orderId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  if (gate.access.isPlatform) return notFound()
  const order = await getSiteOrder(gate.access, orderId)
  return order ? Response.json(order) : notFound()
}

// POST { action, reason?, note? }. accept, reject, seller-cancel, mark-delivered, report-returned and
// report-lost need siteorders.manage on the order's shop; pack, hand-over and daraz-stock need
// siteorders.fulfil. Anything else is 400. A missing order and another shop's order are both 404.
export async function POST(req: Request, ctx: Ctx) {
  const { orderId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const { access, user } = gate
  if (access.isPlatform) return notFound()
  const input = await body(req)
  const action = typeof input.action === 'string' ? input.action : ''
  const manage = (SELLER_ACTIONS.manage as string[]).includes(action)
  const fulfil = (SELLER_ACTIONS.fulfil as string[]).includes(action) || action === 'daraz-stock'
  if (!manage && !fulfil) return Response.json({ error: 'Unknown action' }, { status: 400 })

  const shopId = await siteOrderShop(access, orderId)
  if (!shopId) return notFound()
  const ability = manage ? 'siteorders.manage' : 'siteorders.fulfil'
  if (!access.can(ability, shopId)) return forbidden()

  if (action === 'daraz-stock') {
    const ok = await markDarazStock(orderId, { profileId: user.sub, shopIds: access.shopsWith('siteorders.fulfil') })
    return ok ? Response.json({ ok: true }) : notFound()
  }
  const reason = typeof input.reason === 'string' ? input.reason : undefined
  const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim().slice(0, 500) : undefined
  const result = await actOnVendorOrder(orderId, action as Action, {
    actor: actorOf(access, shopId), profileId: user.sub, shopIds: access.shopsWith(ability), reason, note,
  })
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status })
  return Response.json({ ok: true, stage: result.stage, changed: result.changed })
}
