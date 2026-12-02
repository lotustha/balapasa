import { requireVendor } from '@/lib/vendor/context'
import { getAccount, updateAccount } from '@/lib/vendor/queries'
import { body } from '@/lib/vendor/http'

export const dynamic = 'force-dynamic'

export async function GET() {
  const gate = await requireVendor('account.manage')
  if ('error' in gate) return gate.error
  return Response.json(await getAccount(gate.access))
}

// PATCH { contactName?, phone?, email? }. The business name and PAN are what was approved; changing them is the admin's.
export async function PATCH(req: Request) {
  const gate = await requireVendor('account.manage')
  if ('error' in gate) return gate.error
  const account = await updateAccount(gate.access, await body(req))
  if (!account) return Response.json({ error: 'Forbidden' }, { status: 403 })
  if ('error' in account) return Response.json({ error: account.error }, { status: account.status ?? 400 })
  return Response.json(account)
}
