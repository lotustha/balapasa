import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { body } from '@/lib/vendor/http'
import { validateKeepInput } from '@/lib/catalog/blacklist'
import { keepBlock } from '@/lib/catalog/blacklist-store'
import { sendReviewAnswerEmail } from '@/lib/vendor/emails'

export const dynamic = 'force-dynamic'

const NOTHING_OPEN = 'There is no open review request.'

// POST { kind: 'product' | 'shop' | 'seller', id, answer } → { ok: true }. "Keep the block":
// answers the vendor's open review request with 10 to 500 characters the vendor reads, records
// who answered and when, and emails the answer to the vendor owner. 409 when nothing is open
// (never asked, answered already, or lifted).
export async function POST(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const checked = validateKeepInput(await body(req))
  if ('error' in checked) return Response.json({ error: checked.error }, { status: 400 })
  const { kind, id, answer } = checked.value

  const result = await keepBlock(kind, id, answer, guard.user.sub, new Date())
  if ('error' in result) {
    return Response.json({ error: result.status === 409 ? NOTHING_OPEN : result.error }, { status: result.status })
  }
  // The vendor's card shows the answer.
  revalidatePath('/', 'layout')
  if (result.vendorEmail) await sendReviewAnswerEmail(result.vendorEmail, { kind, names: result.names, answer })
  return Response.json({ ok: true })
}
