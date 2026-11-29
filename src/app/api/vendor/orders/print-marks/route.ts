import type { NextRequest } from 'next/server'
import { requireVendor } from '@/lib/vendor/context'
import { body, notFound } from '@/lib/vendor/http'
import { markLabelsByHand, markPrinted } from '@/lib/vendor/queries'
import { parseOrderIds, printKind } from '@/lib/vendor/print-rules'

export const dynamic = 'force-dynamic'

// POST /api/vendor/orders/print-marks { orderIds, kind, printed }: sets a printed mark to now, or
// clears it, on the caller's orders among those ids. For paper printed from Seller Center, or a
// print that jammed. Nothing here reaches Daraz.
export async function POST(req: NextRequest) {
  const gate = await requireVendor('orders.view')
  if ('error' in gate) return gate.error

  const input = await body(req)
  const kind = printKind(input.kind)
  if (!kind) return Response.json({ error: 'Choose labels, invoices or the pick list.' }, { status: 400 })
  if (typeof input.printed !== 'boolean') return Response.json({ error: 'Say whether the orders are printed or not.' }, { status: 400 })
  const ids = parseOrderIds(input.orderIds)
  if (!ids.ok) return Response.json({ error: ids.error }, { status: 400 })

  const at = input.printed ? new Date() : null
  const updated = kind === 'label'
    ? await markLabelsByHand(gate.access, ids.ids, at)
    : await markPrinted(gate.access, ids.ids, kind, at)
  if (updated === 0) return notFound()
  return Response.json({ updated })
}
