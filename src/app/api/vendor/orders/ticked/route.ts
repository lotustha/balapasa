import type { NextRequest } from 'next/server'
import { requireVendor } from '@/lib/vendor/context'
import { body } from '@/lib/vendor/http'
import { tickedState } from '@/lib/vendor/queries'
import { MAX_PRINT_ORDERS, SAY, parseOrderIds } from '@/lib/vendor/print-rules'

export const dynamic = 'force-dynamic'

/** Ticks are kept across pages, so the dialog may ask about more orders than one print takes. */
const MAX_TICKED = MAX_PRINT_ORDERS * 5

// POST /api/vendor/orders/ticked { orderIds }: for the caller's orders among those ids, each one's
// printed marks and its state for each paper, and how old each shop's copy of Daraz's orders is.
// A read: it writes nothing. Ids that are not the caller's give no row and no error.
export async function POST(req: NextRequest) {
  const gate = await requireVendor('orders.view')
  if ('error' in gate) return gate.error

  const ids = parseOrderIds((await body(req)).orderIds, MAX_TICKED)
  if (!ids.ok) {
    const error = ids.error === SAY.tooMany ? `Untick some orders first: at most ${MAX_TICKED} can be checked at a time.` : ids.error
    return Response.json({ error }, { status: 400 })
  }
  return Response.json(await tickedState(gate.access, ids.ids))
}
