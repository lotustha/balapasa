import type { NextRequest } from 'next/server'
import { requireVendor } from '@/lib/vendor/context'
import { body } from '@/lib/vendor/http'
import { SAY, crossSite } from '@/lib/vendor/print-rules'
import { parseSitePrint } from '@/lib/vendor/site-print-rules'
import { siteMessageResponse, sitePrintResponse } from '@/lib/vendor/site-print'

export const dynamic = 'force-dynamic'

/** The fields of a print request, from the panel's form post or from JSON. */
async function fields(req: NextRequest): Promise<Record<string, unknown>> {
  const type = (req.headers.get('content-type') ?? '').toLowerCase()
  if (type.includes('application/x-www-form-urlencoded') || type.includes('multipart/form-data')) {
    const form = await req.formData().catch(() => null)
    if (!form) return {}
    const text = (name: string) => { const v = form.get(name); return typeof v === 'string' ? v : undefined }
    return { kind: text('kind'), ids: text('ids') ?? text('orderIds'), paper: text('paper') }
  }
  const json = await body(req)
  return { kind: json.kind, ids: json.ids ?? json.orderIds, paper: json.paper }
}

// POST /api/vendor/site-orders/print: kind=label|invoice|pick-list, ids (our order ids), paper.
// The answer opens in its own tab, so it is always a page under the print headers: the document,
// or a sentence saying why there is none. Nothing is fetched from Daraz or a courier.
export async function POST(req: NextRequest) {
  const gate = await requireVendor()
  if ('error' in gate) {
    const status = gate.error.status
    return status === 401 ? siteMessageResponse(401, 'Signed out', SAY.signedOut) : siteMessageResponse(status, 'No access', SAY.forbidden)
  }
  const { access } = gate
  // The platform vendor's website orders are in the admin: this door does not exist for it.
  if (access.isPlatform) return siteMessageResponse(404, 'Not found', 'This page does not exist.')
  if (!access.can('siteorders.fulfil')) return siteMessageResponse(403, 'No access', SAY.forbidden)
  if (crossSite(req.headers.get('sec-fetch-site'))) return siteMessageResponse(403, 'Not printed', 'This print was not started from the website orders. Go back to the website orders and print from there.')

  const parsed = parseSitePrint(await fields(req))
  if ('error' in parsed) return siteMessageResponse(400, 'Not printed', parsed.error)

  try {
    return await sitePrintResponse(access, parsed)
  } catch (e) {
    console.error(`[site print] ${e instanceof Error ? e.message.slice(0, 300) : 'failed'}`)
    return siteMessageResponse(500, 'Not printed', 'Something went wrong while preparing this print. Go back to the website orders and try again.')
  }
}
