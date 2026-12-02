import { requireVendorOwnerForCredit } from '@/lib/vendor/context'
import { notFound } from '@/lib/vendor/http'
import { cancelWithdrawal } from '@/lib/vendor/credit'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// DELETE: the vendor withdraws a request that is still pending. Owners only, a suspended vendor's
// owner too: they may ask for their money back, so they may take the request back as well.
export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const gate = await requireVendorOwnerForCredit()
  if ('error' in gate) return gate.error
  const result = await cancelWithdrawal(gate.access, id)
  if (!result) return notFound()
  if (result === 'already-decided') return Response.json({ error: 'This request was already decided.' }, { status: 409 })
  return Response.json({ ok: true })
}
