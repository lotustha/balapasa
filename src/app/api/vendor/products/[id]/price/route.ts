import { requireVendor } from '@/lib/vendor/context'
import { body, notFound } from '@/lib/vendor/http'
import { getProductPrice, setProductPrice } from '@/lib/vendor/product-price'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// One product's price against Daraz, for the owners of its shop's account. A manager, a packer, the platform
// vendor and a product of another vendor all get the same "Not found"; a banned shop answers 403 on a write.
//
// GET → the Daraz price the catalog job stored, the price here, the product's own rule and its shop's rule.
// PUT { mode, value?, price?, variants? } → the same, with `applied`:
//   DEFAULT (follow the shop's rule), SAME, PERCENT or AMOUNT (value: negative is below Daraz), or
//   MANUAL with `price` (or `variants: [{ id, price }]` for a product whose options have their own prices):
//   "I set this price myself", which the catalog job then leaves alone.
export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const state = await getProductPrice(gate.access, id)
  return state ? Response.json(state) : notFound()
}

export async function PUT(req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const { mode, value, price, variants } = await body(req)
  const out = await setProductPrice(gate.access, id, { mode, value, price, variants })
  if (!out) return notFound()
  if ('error' in out) return Response.json({ error: out.error }, { status: out.status ?? 400 })
  return Response.json({ ...out.state, applied: out.applied })
}
