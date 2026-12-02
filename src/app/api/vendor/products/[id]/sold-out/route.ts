import { requireVendor } from '@/lib/vendor/context'
import { body, forbidden, notFound } from '@/lib/vendor/http'
import { setSoldOutHere } from '@/lib/vendor/credit'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// PUT { soldOut: boolean }: "Sold out on the website", the one thing about a product a seller may
// change. Owners and managers of the product's shop (siteorders.manage).
export async function PUT(req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  if (gate.access.isPlatform) return notFound()
  if (!gate.access.can('siteorders.manage')) return forbidden()
  const input = await body(req)
  if (typeof input.soldOut !== 'boolean') return Response.json({ error: 'soldOut must be true or false' }, { status: 400 })
  const result = await setSoldOutHere(gate.access, id, input.soldOut)
  return result ? Response.json({ ok: true, soldOut: input.soldOut }) : notFound()
}
