import { requireVendor } from '@/lib/vendor/context'
import { respond } from '@/lib/vendor/http'
import { cancelBooking } from '@/lib/vendor-orders/sponsored'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// DELETE: the owner cancels one of the vendor's bookings that has not ended. A full refund before
// its first day, the unused whole days once it runs, nothing on its last day.
export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const gate = await requireVendor('promo.manage')
  if ('error' in gate) return gate.error
  return respond(await cancelBooking({ access: gate.access }, id))
}
