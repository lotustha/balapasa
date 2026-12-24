import { getCurrentUser } from '@/lib/auth'
import { fail, MSG } from '@/lib/phone-auth-server'
import { confirmProvenNumber } from '@/lib/wa-signin-server'

// POST, right after an email and password sign-in: confirms the number this browser has just proven on WhatsApp.
export async function POST() {
  const me = await getCurrentUser()
  if (!me) return fail(MSG.signInFirst, 401)
  return Response.json({ confirmed: await confirmProvenNumber(me.sub) })
}
