import { requireVendorOwnerForCredit } from '@/lib/vendor/context'
import { body, notFound } from '@/lib/vendor/http'
import { listWithdrawals, requestWithdrawal } from '@/lib/vendor/credit'

export const dynamic = 'force-dynamic'

// GET: this vendor's requests for unused credit back.
export async function GET() {
  const gate = await requireVendorOwnerForCredit()
  if ('error' in gate) return gate.error
  const rows = await listWithdrawals(gate.access)
  return rows ? Response.json({ withdrawals: rows }) : notFound()
}

// POST { amount, payTo }: ask for unused credit back. Owners only, a suspended vendor's owner too.
export async function POST(req: Request) {
  const gate = await requireVendorOwnerForCredit()
  if ('error' in gate) return gate.error
  const result = await requestWithdrawal(gate.access, await body(req))
  if (!result) return notFound()
  if ('error' in result) return Response.json({ error: result.error }, { status: 400 })
  return Response.json(result, { status: 201 })
}
