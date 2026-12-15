import { getCurrentUser } from '@/lib/auth'
import { isCodePurpose, isPlaceholderEmail, codeMessage } from '@/lib/phone-auth'
import { linkTaken, pickResetAccount, signupTaken } from '@/lib/phone-login-rules'
import {
  MSG, chargeLookup, dropCode, fail, findProfile, issueCode, phoneOf, profilesWithPhone, readBody,
} from '@/lib/phone-auth-server'
import { waOnWhatsApp, waSendLinked } from '@/lib/wa-bot'

// POST { phone, purpose: 'signup' | 'reset' | 'link' } → sends a 6-digit code on WhatsApp.
//   200 { sent: true, onWhatsApp: true }    code sent
//   200 { sent: false, onWhatsApp: false }  number not on WhatsApp (signup, link: go on without a code)
//   400 not on WhatsApp for reset, bad number or purpose; 401 link signed out (or account gone);
//   404 reset: no customer account this number belongs to (confirmed, or phone-only);
//   409 number taken; 429 too many; 503 WhatsApp helper down or send failed.
export async function POST(req: Request) {
  const body = await readBody(req)
  if (!isCodePurpose(body.purpose)) return fail('Unknown purpose', 400)
  const purpose = body.purpose
  const phone = phoneOf(body.phone)
  if (!phone) return fail(MSG.badPhone, 400)

  // A link code is for the signed-in account that still exists, and is bound to it.
  const user = purpose === 'link' ? await getCurrentUser() : null
  if (purpose === 'link' && !user) return fail(MSG.signInFirst, 401)
  const me = user ? await findProfile(user.sub) : null
  if (purpose === 'link' && !me) return fail(MSG.signInFirst, 401)

  // Counted before any lookup: the answers below say whether a number has an account or WhatsApp.
  const limited = chargeLookup(req, 'code', phone)
  if (limited) return limited

  const rows = await profilesWithPhone(phone)
  if (purpose === 'signup' && signupTaken(rows, isPlaceholderEmail)) return fail(MSG.taken, 409)
  if (purpose === 'reset' && !pickResetAccount(rows, isPlaceholderEmail)) return fail(MSG.noAccount, 404)
  if (purpose === 'link' && linkTaken(rows, me!.id)) return fail(MSG.taken, 409)

  const wa = await waOnWhatsApp(phone)
  if (!wa.ok) {
    console.warn('[phone-code] WhatsApp check failed:', wa.status, wa.error)
    return fail(MSG.waDown, 503)
  }
  if (!wa.onWhatsApp) {
    if (purpose === 'reset') return fail(MSG.notOnWhatsApp, 400, { sent: false, onWhatsApp: false })
    return Response.json({ sent: false, onWhatsApp: false })
  }

  const issued = await issueCode(phone, purpose, me?.id)
  const sent = await waSendLinked(`977${phone}@s.whatsapp.net`, codeMessage(issued.code))
  if (!sent.ok) {
    await dropCode(issued.id)
    console.warn('[phone-code] code not sent on WhatsApp:', sent.status, sent.error)
    return fail(MSG.waDown, 503)
  }
  return Response.json({ sent: true, onWhatsApp: true })
}
