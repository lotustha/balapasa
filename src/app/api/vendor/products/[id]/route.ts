import { requireShopFeature, requireVendor } from '@/lib/vendor/context'
import { body, notFound } from '@/lib/vendor/http'
import { deleteSellerProduct, getSellerProduct, updateSellerProduct } from '@/lib/vendor/product-edit-store'

export const dynamic = 'force-dynamic'

// One of the seller's own products (products.edit). The shop comes from the query or the body and is
// checked by the two gates; the product is then looked for in that shop only, so a product of another
// shop answers 404 like a missing one, and a product copied from Daraz answers a write with 409.
//
// GET    ?shopId=                 → the editor's fields, the state, the reviewer's note, and `draft`
// PATCH  { shopId, ...fields }    → { id, waiting }: only the fields sent are changed
// DELETE { shopId } or ?shopId=   → { ok: true }, or 409 when an order names the product

const shopOf = (req: Request, input: Record<string, unknown> = {}): string => {
  const sent = typeof input.shopId === 'string' ? input.shopId : new URL(req.url).searchParams.get('shopId')
  return sent ?? ''
}
const noShop = () => Response.json({ error: 'Choose a shop' }, { status: 400 })

export async function GET(req: Request, ctx: RouteContext<'/api/vendor/products/[id]'>) {
  const { id } = await ctx.params
  const shopId = shopOf(req)
  if (!shopId) return noShop()
  const gate = await requireVendor('catalog.view', shopId)
  if ('error' in gate) return gate.error
  const feature = await requireShopFeature(gate.access, shopId, 'products.edit')
  if ('error' in feature) return feature.error
  const product = await getSellerProduct(shopId, id)
  return product ? Response.json(product) : notFound()
}

export async function PATCH(req: Request, ctx: RouteContext<'/api/vendor/products/[id]'>) {
  const { id } = await ctx.params
  const input = await body(req)
  const shopId = shopOf(req, input)
  if (!shopId) return noShop()
  const gate = await requireVendor('catalog.edit', shopId)
  if ('error' in gate) return gate.error
  const feature = await requireShopFeature(gate.access, shopId, 'products.edit')
  if ('error' in feature) return feature.error
  const out = await updateSellerProduct(shopId, id, input, gate.user.sub)
  if (!out.ok) return Response.json({ error: out.error, ...('field' in out && out.field ? { field: out.field } : {}) }, { status: out.status })
  return Response.json({ id: out.id, waiting: out.waiting })
}

export async function DELETE(req: Request, ctx: RouteContext<'/api/vendor/products/[id]'>) {
  const { id } = await ctx.params
  const input = await body(req)
  const shopId = shopOf(req, input)
  if (!shopId) return noShop()
  const gate = await requireVendor('catalog.edit', shopId)
  if ('error' in gate) return gate.error
  const feature = await requireShopFeature(gate.access, shopId, 'products.edit')
  if ('error' in feature) return feature.error
  const out = await deleteSellerProduct(shopId, id)
  if (!out.ok) return Response.json({ error: out.error }, { status: out.status })
  return Response.json({ ok: true })
}
