import { requireVendor } from '@/lib/vendor/context'
import { cancelInvite } from '@/lib/vendor/team'
import { respond } from '@/lib/vendor/http'

export async function DELETE(_req: Request, ctx: { params: Promise<{ inviteId: string }> }) {
  const { inviteId } = await ctx.params
  const gate = await requireVendor('team.manage')
  if ('error' in gate) return gate.error
  return respond(await cancelInvite(gate.access, inviteId))
}
