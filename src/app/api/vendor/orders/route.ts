import type { NextRequest } from 'next/server'
import { requireVendor } from '@/lib/vendor/context'
import { listOrders, listShops } from '@/lib/vendor/queries'

export const dynamic = 'force-dynamic'

// GET /api/vendor/orders?shopId=&state=open|closed&q=&page=&unprinted=label|invoice|pick-list: Daraz orders of
// the caller's shops, each with its printed marks and print states. Read-only. `unprinted` is the to-do
// list for one paper; while it is set, `state` is ignored.
export async function GET(req: NextRequest) {
  const gate = await requireVendor('orders.view')
  if ('error' in gate) return gate.error
  const sp = req.nextUrl.searchParams
  const [page, shops] = await Promise.all([
    listOrders(gate.access, {
      shopId: sp.get('shopId'), state: sp.get('state'), q: sp.get('q'), page: parseInt(sp.get('page') ?? '1', 10) || 1,
      unprinted: sp.get('unprinted'),
    }),
    listShops(gate.access),
  ])
  return Response.json({ ...page, shops: shops.map(s => ({ id: s.id, name: s.name, status: s.status, lastSyncAt: s.connection?.lastSyncAt ?? null })) })
}
