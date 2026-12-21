import { requireShopFeature, requireVendor } from '@/lib/vendor/context'
import { body } from '@/lib/vendor/http'
import { listProducts, type ProductState } from '@/lib/vendor/queries'
import { createSellerProduct } from '@/lib/vendor/product-edit-store'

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

// POST /api/vendor/products { shopId, ...fields } → 201 { id, waiting }
// A product the seller makes in one of their shops (products.edit). The shop is checked by the two
// gates; the fields are read by the store through a whitelist, so nothing else in the body is written.
export async function POST(req: Request) {
  const input = await body(req)
  const shopId = typeof input.shopId === 'string' ? input.shopId : ''
  if (!shopId) return Response.json({ error: 'Choose a shop' }, { status: 400 })
  const gate = await requireVendor('catalog.edit', shopId)
  if ('error' in gate) return gate.error
  const feature = await requireShopFeature(gate.access, shopId, 'products.edit')
  if ('error' in feature) return feature.error
  const out = await createSellerProduct(shopId, input, gate.user.sub)
  if (!out.ok) return Response.json({ error: out.error, ...('field' in out && out.field ? { field: out.field } : {}) }, { status: out.status })
  return Response.json({ id: out.id, waiting: out.waiting }, { status: 201 })
}
