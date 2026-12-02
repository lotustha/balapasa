import { requireVendor } from '@/lib/vendor/context'
import { forbidden, notFound } from '@/lib/vendor/http'
import { cancelTopUp } from '@/lib/vendor/credit'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// DELETE: the vendor withdraws a top-up that is still pending. One conditional statement: a
// request the admin has decided answers 409.
export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  if (gate.access.isPlatform) return notFound()
  if (!gate.access.can('credit.topup')) return forbidden()
  const result = await cancelTopUp(gate.access, id)
  if (!result) return notFound()
  if (result === 'already-decided') return Response.json({ error: 'This top-up was already decided.' }, { status: 409 })
  return Response.json({ ok: true })
}
