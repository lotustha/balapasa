import { requireRole } from '@/lib/auth'
import { listTopUpQueue } from '@/lib/vendor-orders/admin'

export const dynamic = 'force-dynamic'

// GET ?status=PENDING|DECIDED → the top-up requests, with the same-reference and same-file warnings.
export async function GET(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const status = new URL(req.url).searchParams.get('status') === 'DECIDED' ? 'DECIDED' : 'PENDING'
  return Response.json({ topUps: await listTopUpQueue(status) })
}
