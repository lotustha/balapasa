import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { body } from '@/lib/vendor/http'
import { validateLiftInput } from '@/lib/catalog/blacklist'
import { banNotice, liftSellerBan } from '@/lib/catalog/blacklist-store'
import { stampPublicSinceQuietly } from '@/lib/catalog/admin'
import { sendBlacklistEmail } from '@/lib/vendor/emails'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ banId: string }> }

// POST { liftNote } → { ok: true }. Lifts a seller ban with a required note: the shop bans it
// created (not a shop ban placed separately before it) and its identities that no other active
// ban covers. The vendor's status is not touched, so a vendor banned while SUSPENDED is still
// SUSPENDED afterwards, and the email says so.
export async function POST(req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { banId } = await ctx.params
  const checked = validateLiftInput(await body(req))
  if ('error' in checked) return Response.json({ error: checked.error }, { status: 400 })
  if (checked.value.ids.length) return Response.json({ error: 'Send the lift note only.' }, { status: 400 })

  const out = await liftSellerBan(banId, checked.value.liftNote, guard.user.sub)
  if ('error' in out) return Response.json({ error: out.error }, { status: out.status })
  await stampPublicSinceQuietly()
  revalidatePath('/', 'layout')

  const notice = await banNotice('seller', banId, true)
  if (notice) {
    await sendBlacklistEmail(notice.to, {
      kind: 'seller', names: notice.names, reason: notice.reason, vendorNote: null, lifted: true, stillHiddenBecause: notice.stillHiddenBecause,
    })
  }
  return Response.json({ ok: true })
}
