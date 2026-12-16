import { requireRole } from '@/lib/auth'
import { getAnalyticsSummary } from '@/lib/admin-analytics'

export const dynamic = 'force-dynamic'

// Same numbers as /admin/analytics (house orders only). MANAGER, like the page.
export async function GET() {
  const guard = await requireRole('MANAGER')
  if ('error' in guard) return guard.error
  const summary = await getAnalyticsSummary()
  if (!summary) return Response.json({ error: 'Failed to load analytics' }, { status: 500 })
  return Response.json(summary)
}
