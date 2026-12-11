import { requireVendor } from '@/lib/vendor/context'
import { body, forbidden, notFound } from '@/lib/vendor/http'
import { startConnect } from '@/lib/vendor/daraz-connect'

export const dynamic = 'force-dynamic'

// POST { shopId? }: Daraz's login address for "Connect Daraz" on a shop (reconnects it) or, with
// no shopId, "Add a shop from Daraz" (a new shop is made from the account). Owners only, and only
// once Bala Pasa has opened connecting to sellers (DARAZ_SELLER_CONNECT); until then 403.
export async function POST(req: Request) {
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const raw = await body(req)
  const shopId = typeof raw?.shopId === 'string' && raw.shopId ? raw.shopId : null
  if (shopId) {
    if (!gate.access.can('orders.view', shopId)) return notFound()
    if (!gate.access.can('daraz.connect', shopId)) return forbidden()
  } else if (!gate.access.isOwner || !gate.access.can('shops.manage')) {
    return forbidden()
  }
  const r = await startConnect({ vendorId: gate.access.vendorId, shopId, actorId: gate.user.sub, byStaff: false })
  return r.ok ? Response.json({ url: r.url }) : Response.json({ error: r.error }, { status: r.status })
}
