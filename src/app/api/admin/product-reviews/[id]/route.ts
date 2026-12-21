import { requireRole } from '@/lib/auth'
import { readReviewDecision } from '@/lib/catalog/product-review'
import { decideReview } from '@/lib/catalog/product-review-store'

export const dynamic = 'force-dynamic'

// POST /api/admin/product-reviews/[id] { approve, note?, submittedAt } → { ok: true }
// The decision on one waiting product. submittedAt is the one the queue showed: a product sent
// again since answers 409, so nothing is approved unseen. Not approved needs a note of 3 to 500
// characters. Managers and up.
export async function POST(req: Request, ctx: RouteContext<'/api/admin/product-reviews/[id]'>) {
  const guard = await requireRole('MANAGER')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  const raw: unknown = await req.json().catch(() => null)
  const read = readReviewDecision(raw)
  if (!read.ok) return Response.json({ error: read.error }, { status: 400 })
  const result = await decideReview(id, read.decision, guard.user.sub)
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status })
  return Response.json({ ok: true })
}
