import { requireRole } from '@/lib/auth'
import { body, notFound } from '@/lib/vendor/http'
import { approveTopUp, rejectTopUp } from '@/lib/vendor-orders/admin'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

const decided = (error: string) => /already decided/.test(error)

// POST { action: 'approve', approvedRs?, note? } credits the vendor (the amount the statement shows
// when it differs); { action: 'reject', note } refuses it with the reason the vendor reads.
// A request already decided answers 409 and changes nothing.
export async function POST(req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  const input = await body(req)
  if (input.action === 'approve') {
    const sent = input.approvedRs
    const approvedRs = sent === undefined || sent === null || sent === '' ? undefined : Number(sent)
    const r = await approveTopUp(id, { approvedRs, note: typeof input.note === 'string' ? input.note : undefined }, guard.user.sub)
    if (!r) return notFound()
    if ('error' in r) return Response.json({ error: r.error }, { status: decided(r.error) ? 409 : 400 })
    return Response.json(r)
  }
  if (input.action === 'reject') {
    const r = await rejectTopUp(id, typeof input.note === 'string' ? input.note : '', guard.user.sub)
    if (r === false) return notFound()
    if (r !== true) return Response.json({ error: r.error }, { status: decided(r.error) ? 409 : 400 })
    return Response.json({ ok: true })
  }
  return Response.json({ error: 'Choose approve or reject.' }, { status: 400 })
}
