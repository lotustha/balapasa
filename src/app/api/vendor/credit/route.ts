import { requireVendorOwnerForCredit } from '@/lib/vendor/context'
import { notFound } from '@/lib/vendor/http'
import { getCredit, listTopUps, listWithdrawals, rateNotices, topUpInfo, withdrawalBlock } from '@/lib/vendor/credit'
import { CREDIT_BACK } from '@/lib/vendor/topup-rules'

export const dynamic = 'force-dynamic'

// GET /api/vendor/credit: the account, the floor, the level, the rates, the top-up instructions,
// the rate notices and the requests for credit back. Owners only; a suspended vendor's owner too.
export async function GET() {
  const gate = await requireVendorOwnerForCredit()
  if ('error' in gate) return gate.error
  const { access } = gate
  const credit = await getCredit(access)
  if (!credit) return notFound()
  // The top-up requests ride along, so a suspended owner (whom the top-ups route refuses) still sees them.
  const [topUp, notices, withdrawals, topUps, withdrawalRefusal] = await Promise.all([
    topUpInfo(), rateNotices(access, new Date()), listWithdrawals(access), listTopUps(access), withdrawalBlock(access),
  ])
  return Response.json({ ...credit, topUp, creditBack: CREDIT_BACK, rateNotices: notices, withdrawals: withdrawals ?? [], topUps: topUps ?? [], withdrawalRefusal })
}
