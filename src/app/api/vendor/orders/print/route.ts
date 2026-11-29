import type { NextRequest } from 'next/server'
import { requireVendor } from '@/lib/vendor/context'
import { body } from '@/lib/vendor/http'
import { messageResponse, printResponse } from '@/lib/vendor/print'
import { SAY, crossSite, parsePrintRequest } from '@/lib/vendor/print-rules'

export const dynamic = 'force-dynamic'

/** The fields of a print request, from the panel's form post or from JSON. */
async function fields(req: NextRequest): Promise<Record<string, unknown>> {
  const type = (req.headers.get('content-type') ?? '').toLowerCase()
  if (type.includes('application/x-www-form-urlencoded') || type.includes('multipart/form-data')) {
    const form = await req.formData().catch(() => null)
    if (!form) return {}
    const text = (name: string) => { const v = form.get(name); return typeof v === 'string' ? v : undefined }
    return { kind: text('kind'), ids: text('ids') ?? text('orderIds'), paper: text('paper'), reprint: text('reprint'), ask: text('ask') }
  }
  const json = await body(req)
  return { kind: json.kind, ids: json.ids ?? json.orderIds, paper: json.paper, reprint: json.reprint, ask: json.ask }
}

// POST /api/vendor/orders/print: kind=label|invoice|pick-list, ids (our order ids), paper, reprint, ask.
// The answer opens in its own tab, so it is always a page under the print headers: the document, or
// a sentence saying why there is none. Labels and invoices are read from Daraz; nothing is changed there.
export async function POST(req: NextRequest) {
  const gate = await requireVendor('orders.view')
  if ('error' in gate) {
    const status = gate.error.status
    return status === 401 ? messageResponse(401, 'Signed out', SAY.signedOut) : messageResponse(status, 'No access', SAY.forbidden)
  }
  if (crossSite(req.headers.get('sec-fetch-site'))) return messageResponse(403, 'Not printed', SAY.crossSite)

  const parsed = parsePrintRequest(await fields(req))
  if (!parsed.ok) return messageResponse(400, 'Not printed', parsed.error)

  try {
    return await printResponse(gate.access, parsed.data)
  } catch (e) {
    // The cause goes to the server log; the tab gets a sentence, never the error.
    console.error(`[daraz print] ${e instanceof Error ? e.message.slice(0, 300) : 'failed'}`)
    return messageResponse(500, 'Not printed', 'Something went wrong while preparing this print. Go back to the orders list and try again.')
  }
}
