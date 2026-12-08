import { requireVendor } from '@/lib/vendor/context'
import { endHolidayNow, getStoreStatus, saveHoliday } from '@/lib/vendor/store-status'
import { body, notFound } from '@/lib/vendor/http'

// A shop's holiday, set by its vendor's owner. Another vendor's shop answers "not found"; the
// rules and the hold check are in store-status.ts. Nothing here rebuilds the storefront: a
// holiday's start and end are boundaries, and the boundary check handles them.
export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ shopId: string }> }

/** The card's facts: what is in effect, the holiday set, the hours and days used. */
export async function GET(_req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const status = await getStoreStatus(gate.access, shopId)
  return status ? Response.json(status, { headers: { 'Cache-Control': 'private, no-store' } }) : notFound()
}

// PUT { start, end }: two Nepal days, YYYY-MM-DD, the last day included.
export async function PUT(req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const input = await body(req)
  const result = await saveHoliday(gate.access, shopId, { start: input.start, end: input.end }, gate.user.sub, new Date())
  if (!result.ok) return result.status === 404 ? notFound() : Response.json({ error: result.error }, { status: result.status })
  return Response.json(await getStoreStatus(gate.access, shopId))
}

// DELETE: removes a holiday that has not begun, or ends a running one today.
export async function DELETE(_req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const result = await endHolidayNow(gate.access, shopId, gate.user.sub, new Date())
  if (!result.ok) return result.status === 404 ? notFound() : Response.json({ error: result.error }, { status: result.status })
  return Response.json(await getStoreStatus(gate.access, shopId))
}
