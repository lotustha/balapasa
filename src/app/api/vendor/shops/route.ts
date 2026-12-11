import { sellerConnectOpen } from '@/lib/vendor/daraz-connect'
import { requireVendor } from '@/lib/vendor/context'
import { createShop, listShops } from '@/lib/vendor/queries'
import { body } from '@/lib/vendor/http'

export const dynamic = 'force-dynamic'

export async function GET() {
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const canAdd = gate.access.can('shops.manage')
  // "Add a shop from Daraz" shows once Bala Pasa has opened connecting to sellers, to owners only.
  const canConnectNew = canAdd && gate.access.isOwner && await sellerConnectOpen()
  return Response.json({ shops: await listShops(gate.access), canAdd, canConnectNew })
}

// POST { name, phone?, pickupAddress? } creates a shop. A `logo` sent here is ignored, so a new
// shop's logo is null: the appearance route ([shopId]/appearance) is the only writer of a shop's pictures.
export async function POST(req: Request) {
  const gate = await requireVendor('shops.manage')
  if ('error' in gate) return gate.error
  const shop = await createShop(gate.access, await body(req))
  if (!shop) return Response.json({ error: 'Forbidden' }, { status: 403 })
  if ('error' in shop) return Response.json({ error: shop.error }, { status: 400 })
  return Response.json(shop, { status: 201 })
}
