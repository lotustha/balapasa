import { chargeRequest, readBody } from '@/lib/phone-auth-server'
import { cleanCode } from '@/lib/phone-login-rules'
import { finishWithPin } from '@/lib/wa-signin-server'

// POST { code }: the 6 digits from WhatsApp, in the browser that asked → signed in, or 409 { usePassword }.
export async function POST(req: Request) {
  const limited = chargeRequest(req, 'wa-signin-code')
  if (limited) return limited
  return finishWithPin(cleanCode((await readBody(req)).code))
}
