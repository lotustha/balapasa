import { requireVendor } from '@/lib/vendor/context'
import { listTeam } from '@/lib/vendor/team'

export const dynamic = 'force-dynamic'

export async function GET() {
  const gate = await requireVendor('team.manage')
  if ('error' in gate) return gate.error
  return Response.json(await listTeam(gate.access))
}
