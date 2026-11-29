import type { NextRequest } from 'next/server'
import { requireVendor } from '@/lib/vendor/context'
import { listRuns, listShops } from '@/lib/vendor/queries'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const gate = await requireVendor('synclog.view')
  if ('error' in gate) return gate.error
  const allowed = new Set(gate.access.shopsWith('synclog.view'))
  const [runs, shops] = await Promise.all([
    listRuns(gate.access, { shopId: req.nextUrl.searchParams.get('shopId') }),
    listShops(gate.access),
  ])
  return Response.json({
    runs,
    shops: shops.filter(s => allowed.has(s.id)).map(s => ({ id: s.id, name: s.name, status: s.status, lastSyncAt: s.connection?.lastSyncAt ?? null })),
  })
}
