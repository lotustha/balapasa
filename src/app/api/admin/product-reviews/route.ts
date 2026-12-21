import { requireRole } from '@/lib/auth'
import { countWaiting, listWaiting } from '@/lib/catalog/product-review-store'

export const dynamic = 'force-dynamic'

// GET /api/admin/product-reviews: the seller-made products that wait for staff review, oldest
// first, and how many wait in all. Managers and up, as the admin product routes.
export async function GET() {
  const guard = await requireRole('MANAGER')
  if ('error' in guard) return guard.error
  const [reviews, total] = await Promise.all([listWaiting(), countWaiting()])
  return Response.json({ reviews, total })
}
