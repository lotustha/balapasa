import { requireRole } from '@/lib/auth'
import { body, respond } from '@/lib/vendor/http'
import { adminSponsored, houseBooking, updateSlot } from '@/lib/vendor-orders/sponsored'

export const dynamic = 'force-dynamic'

// GET: the four slots (price, capacity, on sale) and the latest bookings with their day records.
export async function GET() {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  return Response.json(await adminSponsored())
}

// PATCH { key, priceRs?, capacity?, onSale? }: sets one slot (the row is written on the first save).
export async function PATCH(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const input = await body(req)
  return respond(await updateSlot(typeof input.key === 'string' ? input.key : '', input))
}

// POST { slot, productId | shopId, startDay, days }: a booking for one of the website's own shops,
// at no charge and with no ledger entry. It takes capacity like any other.
export async function POST(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  return respond(await houseBooking(guard.user.sub, await body(req)), 201)
}
