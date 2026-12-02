import { requireRole } from '@/lib/auth'
import { body, notFound } from '@/lib/vendor/http'
import { ADMIN_ORDER_ACTIONS, actAsAdmin, getVendorOrderAdmin, type AdminOrderAction } from '@/lib/vendor-orders/admin'
import { FAULTS } from '@/lib/vendor-orders/lifecycle'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ orderId: string }> }

const ACTIONS: string[] = [...ADMIN_ORDER_ACTIONS, 'refund']

// GET → one vendor order with its customer, timeline, private notes, shipments, ledger entries and
// the actions the state machine allows. POST { action, note, fault? }: the note is required and
// private (admin_note); the timeline row the action writes has fixed wording.
export async function GET(_req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const view = await getVendorOrderAdmin((await ctx.params).orderId)
  return view ? Response.json(view) : notFound()
}

export async function POST(req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { orderId } = await ctx.params
  const input = await body(req)
  if (typeof input.action !== 'string' || !ACTIONS.includes(input.action)) return Response.json({ error: 'Unknown action.' }, { status: 400 })
  const fault = typeof input.fault === 'string' && (FAULTS as readonly string[]).includes(input.fault) ? input.fault : undefined
  const r = await actAsAdmin(orderId, input.action as AdminOrderAction, input.note, guard.user.sub, fault)
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status })
  return Response.json(await getVendorOrderAdmin(orderId))
}
