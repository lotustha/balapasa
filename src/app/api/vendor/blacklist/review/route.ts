import { requireVendor } from '@/lib/vendor/context'
import { body } from '@/lib/vendor/http'
import { requestReview } from '@/lib/catalog/blacklist-store'
import type { BlacklistKind } from '@/lib/catalog/blacklist'
import { notifyAdminsOfReview } from '@/lib/vendor/emails'
import { pushToStaff } from '@/lib/push'

export const dynamic = 'force-dynamic'

const KINDS: readonly BlacklistKind[] = ['product', 'shop', 'seller']

// POST /api/vendor/blacklist/review { kind, ids, message }: "Ask for a review" of a product block
// (ids are block ids, up to 50), a shop ban or the seller ban (one id). Owners only, through the
// seat: a seller ban takes account.manage away, and the owner must still be able to ask.
// requestReview checks that every entry is this vendor's (404), the 7 days per entry (409, with
// the day) and the 5 requests a day (429). The answers never carry the admin's private note.
export async function POST(req: Request) {
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  if (!gate.access.isOwner) return Response.json({ error: 'Forbidden' }, { status: 403 })

  const input = await body(req)
  const kind = KINDS.find(k => k === input.kind)
  if (!kind) return Response.json({ error: 'Choose what to ask about.' }, { status: 400 })
  const ids = Array.isArray(input.ids) ? input.ids.filter((x): x is string => typeof x === 'string').map(x => x.trim()).filter(Boolean) : []
  if (!Array.isArray(input.ids) || ids.length !== input.ids.length) return Response.json({ error: 'Choose what to ask about.' }, { status: 400 })
  const message = typeof input.message === 'string' ? input.message : ''

  const result = await requestReview(kind, ids, gate.access.vendorId, message, new Date())
  if (!('ok' in result)) return Response.json({ error: result.error }, { status: result.status })

  // One email and one ping per request. The ping holds no name and no message.
  await notifyAdminsOfReview({ kind, names: result.names, message: message.trim() })
  await pushToStaff({ title: 'Blacklist', body: 'A seller asked for a blacklist review.', data: { screen: 'blacklist' } }).catch(() => {})
  return Response.json({ asked: result.asked, tooSoon: result.tooSoon })
}
