import { requireVendor } from '@/lib/vendor/context'
import { body, notFound, respond } from '@/lib/vendor/http'
import { buyBooking, promotePage, promoteProducts } from '@/lib/vendor-orders/sponsored'

export const dynamic = 'force-dynamic'

// GET: the Promote page (slots on sale, this vendor's bookings with their hours shown, the credit
// available and the warn level). GET ?q=<words>: the owner's own active products for the Buy
// dialog, at most 20. Owners only (promo.manage); 404 for the platform vendor.
export async function GET(req: Request) {
  const gate = await requireVendor('promo.manage')
  if ('error' in gate) return gate.error
  const q = new URL(req.url).searchParams.get('q')
  if (q !== null) {
    const products = await promoteProducts(gate.access, q)
    return products ? Response.json({ products }) : notFound()
  }
  const page = await promotePage(gate.access)
  return page ? Response.json(page) : notFound()
}

// POST { slot, productId | shopId, startDay, days } → { id, pricePaisa }. Charges the credit at
// once (it must leave available credit at or above the warn level); 409 when the position is full
// on one of the days, not on sale, or the credit is short.
export async function POST(req: Request) {
  const gate = await requireVendor('promo.manage')
  if ('error' in gate) return gate.error
  return respond(await buyBooking(gate.access, await body(req)), 201)
}
