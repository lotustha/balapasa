import { requireRole } from '@/lib/auth'
import { body, notFound } from '@/lib/vendor/http'
import { payWithdrawal, rejectWithdrawal } from '@/lib/vendor-orders/admin'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

const conflict = (error: string) => /already decided|no longer covers|banned/.test(error)

// POST { action: 'pay', paymentReference, note? } after the money was sent; { action: 'reject', note }.
export async function POST(req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  const input = await body(req)
  if (input.action === 'pay') {
    const r = await payWithdrawal(id, {
      paymentReference: typeof input.paymentReference === 'string' ? input.paymentReference : '',
      note: typeof input.note === 'string' ? input.note : undefined,
    }, guard.user.sub)
    if (!r) return notFound()
    if ('error' in r) return Response.json({ error: r.error }, { status: conflict(r.error) ? 409 : 400 })
    return Response.json(r)
  }
  if (input.action === 'reject') {
    const r = await rejectWithdrawal(id, typeof input.note === 'string' ? input.note : '', guard.user.sub)
    if (r === false) return notFound()
    if (r !== true) return Response.json({ error: r.error }, { status: conflict(r.error) ? 409 : 400 })
    return Response.json({ ok: true })
  }
  return Response.json({ error: 'Choose pay or reject.' }, { status: 400 })
}
