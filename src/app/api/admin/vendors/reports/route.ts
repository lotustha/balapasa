import { requireRole } from '@/lib/auth'
import { sellingReport } from '@/lib/vendor-orders/admin'
import { addDays, nepalToday } from '@/lib/vendor-orders/report-rules'

export const dynamic = 'force-dynamic'

const DAY = /^\d{4}-\d{2}-\d{2}$/

// GET ?from=&to= (Nepal days, both included; the last 30 days by default, at most a year) →
// selling income by day, month and shop, holds outstanding, credit owed (suspended and shopless
// vendors apart), top-ups approved, withdrawals paid, and both reconciliations run now.
export async function GET(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const p = new URL(req.url).searchParams
  const today = nepalToday(new Date())
  const to = DAY.test(p.get('to') ?? '') ? p.get('to')! : today
  const from = DAY.test(p.get('from') ?? '') ? p.get('from')! : addDays(to, -29)
  if (from > to) return Response.json({ error: 'The first day must come before the last.' }, { status: 400 })
  if (addDays(from, 366) < to) return Response.json({ error: 'Choose at most a year.' }, { status: 400 })
  return Response.json(await sellingReport(from, to))
}
