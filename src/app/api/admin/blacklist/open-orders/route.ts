import { requireRole } from '@/lib/auth'
import { BULK_BLOCK_MAX } from '@/lib/catalog/blacklist'
import { openOrderCount } from '@/lib/catalog/blacklist-store'

export const dynamic = 'force-dynamic'

// GET ?productIds=a,b → { count }: order lines of these products on website orders placed and not
// yet shipped, for the block dialog's "N open orders contain this product".
export async function GET(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const raw = new URL(req.url).searchParams.get('productIds') ?? ''
  const ids = [...new Set(raw.split(',').map(s => s.trim()).filter(Boolean))]
  if (ids.length < 1 || ids.length > BULK_BLOCK_MAX) {
    return Response.json({ error: `Choose between 1 and ${BULK_BLOCK_MAX} products.` }, { status: 400 })
  }
  return Response.json({ count: await openOrderCount(ids) })
}
