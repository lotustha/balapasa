import { requireVendorOwnerForCredit } from '@/lib/vendor/context'
import { notFound } from '@/lib/vendor/http'
import { listEntries } from '@/lib/vendor/credit'

export const dynamic = 'force-dynamic'

// GET /api/vendor/credit/entries?page=: the ledger in words, newest first.
export async function GET(req: Request) {
  const gate = await requireVendorOwnerForCredit()
  if ('error' in gate) return gate.error
  const page = Number(new URL(req.url).searchParams.get('page')) || 1
  const result = await listEntries(gate.access, page)
  return result ? Response.json(result) : notFound()
}
