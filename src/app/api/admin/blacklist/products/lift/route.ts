import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { body } from '@/lib/vendor/http'
import { BULK_BLOCK_MAX, validateLiftInput } from '@/lib/catalog/blacklist'
import { liftProductBlocks, productNotices } from '@/lib/catalog/blacklist-store'
import { sendBlacklistEmail } from '@/lib/vendor/emails'

export const dynamic = 'force-dynamic'

// POST { blockIds, liftNote } → { lifted }. Lifts up to 200 product blocks with one shared note.
// The note is required and also answers any open review request. A block lifted already is not
// counted. The product shows again once it is active and copied from Daraz; the email says so and
// never says it "is back".
export async function POST(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const checked = validateLiftInput(await body(req))
  if ('error' in checked) return Response.json({ error: checked.error }, { status: 400 })
  if (checked.value.ids.length === 0) return Response.json({ error: `Choose between 1 and ${BULK_BLOCK_MAX} blocks.` }, { status: 400 })

  const { lifted } = await liftProductBlocks(checked.value.ids, checked.value.liftNote, guard.user.sub)
  revalidatePath('/', 'layout')

  const notices = await productNotices(lifted)
  for (const n of notices) {
    await sendBlacklistEmail(n.to, { kind: 'product', names: n.names, reason: n.reason, vendorNote: null, lifted: true })
  }
  return Response.json({ lifted: lifted.length })
}
