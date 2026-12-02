import { requireRole } from '@/lib/auth'
import { listVendorOrders, type OrderList } from '@/lib/vendor-orders/admin'
import { STAGES } from '@/lib/vendor-orders/lifecycle'

export const dynamic = 'force-dynamic'

const LISTS: OrderList[] = ['decide', 'stuck', 'rejections']

// GET ?shop=&stage=&late=1&list=decide|stuck|rejections&page= → vendor orders (sellers' packages only).
export async function GET(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const p = new URL(req.url).searchParams
  const stage = p.get('stage') ?? ''
  const list = p.get('list') ?? ''
  return Response.json(await listVendorOrders({
    shop: p.get('shop') || undefined,
    stage: (STAGES as readonly string[]).includes(stage) ? stage : undefined,
    late: p.get('late') === '1',
    list: (LISTS as string[]).includes(list) ? list as OrderList : undefined,
    page: Number(p.get('page') ?? '1'),
  }))
}
