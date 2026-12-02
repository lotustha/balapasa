import { requireVendor } from '@/lib/vendor/context'
import { listProducts, type ProductState } from '@/lib/vendor/queries'

export const dynamic = 'force-dynamic'

const STATES: readonly ProductState[] = ['visible', 'hidden', 'soldout', 'blocked']

// GET /api/vendor/products?shopId=&q=&state=visible|hidden|soldout|blocked&page=
// The products of the shops whose catalog the caller may see. Read-only: Daraz is the master.
export async function GET(req: Request) {
  const gate = await requireVendor('catalog.view')
  if ('error' in gate) return gate.error
  const p = new URL(req.url).searchParams
  const state = STATES.find(s => s === p.get('state')) ?? null
  return Response.json(await listProducts(gate.access, {
    shopId: p.get('shopId'), q: p.get('q'), state, page: Number(p.get('page')) || 1,
  }))
}
