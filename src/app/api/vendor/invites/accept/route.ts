import { getCurrentUser } from '@/lib/auth'
import { acceptInvite } from '@/lib/vendor/team'
import { body, respond } from '@/lib/vendor/http'

// POST { token }: the logged-in invitee joins the vendor. Only the invited email address may accept.
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'Not authenticated' }, { status: 401 })
  const { token } = await body(req)
  if (typeof token !== 'string') return Response.json({ error: 'token is required' }, { status: 400 })
  return respond(await acceptInvite(user.sub, token))
}
