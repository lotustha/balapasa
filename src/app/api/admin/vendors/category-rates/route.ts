import { requireRole } from '@/lib/auth'
import { body, notFound } from '@/lib/vendor/http'
import { categoryRatesView, setCategoryRate } from '@/lib/vendor-orders/admin'

export const dynamic = 'force-dynamic'

// GET → every category with its rate (or the default), changes waiting for their day, and the history.
// POST { categoryId, rate: percent | null, effectiveOn?, withdrawOnly? }: null takes the category's own rate away.
// The rate in force sent again withdraws a change waiting for its day; withdrawOnly refuses anything else.
export async function GET() {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  return Response.json(await categoryRatesView())
}

export async function POST(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const input = await body(req)
  if (typeof input.categoryId !== 'string') return Response.json({ error: 'Choose a category.' }, { status: 400 })
  const r = await setCategoryRate(input.categoryId, input.rate, guard.user.sub, typeof input.effectiveOn === 'string' ? input.effectiveOn : undefined, { withdrawOnly: input.withdrawOnly === true })
  if (!r) return notFound()
  if ('error' in r) return Response.json({ error: r.error }, { status: 400 })
  return Response.json({ ...r, view: await categoryRatesView() })
}
