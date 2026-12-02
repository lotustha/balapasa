import { requireRole } from '@/lib/auth'
import { listWithdrawalQueue } from '@/lib/vendor-orders/admin'

export const dynamic = 'force-dynamic'

// GET ?status=PENDING|DECIDED → requests for unused credit back, with each vendor's available
// credit, its open orders, and the hold a fraud or customer-harm ban puts on paying it.
export async function GET(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const status = new URL(req.url).searchParams.get('status') === 'DECIDED' ? 'DECIDED' : 'PENDING'
  return Response.json({ withdrawals: await listWithdrawalQueue(status) })
}
