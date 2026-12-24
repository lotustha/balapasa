import { chargeRequest, readBody } from '@/lib/phone-auth-server'
import { finishWithLink, linkEnding } from '@/lib/wa-signin-server'

// POST { token, check: true } → { ending } (the number's last digits, or null when the link is no good).
// POST { token } → signed in, or 409 { usePassword }.
export async function POST(req: Request) {
  const limited = chargeRequest(req, 'wa-signin-link')
  if (limited) return limited
  const body = await readBody(req)
  if (body.check === true) return Response.json({ ending: await linkEnding(body.token) })
  return finishWithLink(body.token)
}
