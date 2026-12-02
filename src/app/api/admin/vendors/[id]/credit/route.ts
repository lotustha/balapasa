import { requireRole } from '@/lib/auth'
import { body, notFound } from '@/lib/vendor/http'
import { adjustCredit, vendorCredit } from '@/lib/vendor-orders/admin'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// GET ?page= → the vendor's credit account and its ledger, newest first.
// POST { rupees, note, key } → an adjustment of either sign; the form's key makes a repeat move nothing.
export async function GET(req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const page = Number(new URL(req.url).searchParams.get('page') ?? '1')
  const view = await vendorCredit((await ctx.params).id, page)
  return view ? Response.json(view) : notFound()
}

export async function POST(req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  const input = await body(req)
  const r = await adjustCredit(id, { rupees: input.rupees as number, note: String(input.note ?? ''), key: String(input.key ?? '') }, guard.user.sub)
  if (!r) return notFound()
  if ('error' in r) return Response.json({ error: r.error }, { status: 400 })
  return Response.json(await vendorCredit(id, 1))
}
