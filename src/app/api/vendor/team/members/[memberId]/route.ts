import { requireVendor } from '@/lib/vendor/context'
import { removeMember, updateMember } from '@/lib/vendor/team'
import { body, respond } from '@/lib/vendor/http'

type Ctx = { params: Promise<{ memberId: string }> }

// PATCH { grants?: [{ shopId | null, role }], isOwner?: boolean }
export async function PATCH(req: Request, ctx: Ctx) {
  const { memberId } = await ctx.params
  const gate = await requireVendor('team.manage')
  if ('error' in gate) return gate.error
  return respond(await updateMember(gate.access, memberId, await body(req)))
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { memberId } = await ctx.params
  const gate = await requireVendor('team.manage')
  if ('error' in gate) return gate.error
  return respond(await removeMember(gate.access, memberId))
}
