import { requireRole } from '@/lib/auth'
import { respond } from '@/lib/vendor/http'
import { cancelBooking } from '@/lib/vendor-orders/sponsored'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// DELETE: the admin cancels any booking that has not ended, on the owner's terms (a full refund
// before the start, the unused whole days once it runs).
export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  return respond(await cancelBooking({ adminId: guard.user.sub }, id))
}
