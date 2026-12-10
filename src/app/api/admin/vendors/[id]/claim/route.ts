import { requireRole } from '@/lib/auth'
import { resendClaimLink } from '@/lib/vendor/admin-register'
import { body } from '@/lib/vendor/http'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// POST { email? } → 200 { email, expiresAt }. A new owner claim link for a seller nobody has claimed,
// emailed to `email` when given (it becomes the vendor's email) or to the vendor's email. Older unused
// claim links stop working. Refused once the seller has an owner, on the platform vendor, and while
// the seller is banned (409).
export async function POST(req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  const result = await resendClaimLink(guard.user.sub, id, await body(req))
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status })
  return Response.json(result.data)
}
