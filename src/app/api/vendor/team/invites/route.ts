import { requireVendor } from '@/lib/vendor/context'
import { createInvite } from '@/lib/vendor/team'
import { body, respond } from '@/lib/vendor/http'

// POST { email, grants: [{ shopId | null, role }] }
export async function POST(req: Request) {
  const gate = await requireVendor('team.manage')
  if ('error' in gate) return gate.error
  return respond(await createInvite(gate.access, await body(req)), 201)
}
