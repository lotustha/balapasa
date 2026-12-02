import { requireVendor } from '@/lib/vendor/context'
import { forbidden, notFound } from '@/lib/vendor/http'
import { cancelWithdrawal } from '@/lib/vendor/credit'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// DELETE: the vendor withdraws a request that is still pending.
export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  if (gate.access.isPlatform) return notFound()
  if (!gate.access.can('credit.view')) return forbidden()
  const result = await cancelWithdrawal(gate.access, id)
  if (!result) return notFound()
  if (result === 'already-decided') return Response.json({ error: 'This request was already decided.' }, { status: 409 })
  return Response.json({ ok: true })
}
