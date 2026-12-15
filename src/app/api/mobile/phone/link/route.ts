import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/auth'
import { cleanCode, linkTaken } from '@/lib/phone-login-rules'
import {
  MSG, chargeLookup, chargeRequest, consumeCode, fail, findProfile, phoneOf, profilesWithPhone, readBody, userJson,
} from '@/lib/phone-auth-server'
import { waOnWhatsApp } from '@/lib/wa-bot'

// POST { phone, code? } (signed in) → saves this number on the account. A number on WhatsApp must
// bring the code from /api/mobile/phone/code (purpose link) and is saved confirmed; a number not on
// WhatsApp is saved unconfirmed. 200 { user }.
export async function POST(req: Request) {
  const me = await getCurrentUser()
  if (!me) return fail(MSG.signInFirst, 401)
  const current = await findProfile(me.sub)
  if (!current) return fail(MSG.signInFirst, 401)

  const body = await readBody(req)
  const limitedIp = chargeRequest(req, 'link')
  if (limitedIp) return limitedIp
  const phone = phoneOf(body.phone)
  if (!phone) return fail(MSG.badPhone, 400)

  if (linkTaken(await profilesWithPhone(phone), current.id)) return fail(MSG.taken, 409)

  let verified: boolean
  if (body.code !== undefined && body.code !== null && body.code !== '') {
    const bad = await consumeCode(req, phone, 'link', cleanCode(body.code), current.id)
    if (bad) return bad
    verified = true
  } else {
    const limited = chargeLookup(req, 'link', phone)
    if (limited) return limited
    const wa = await waOnWhatsApp(phone)
    if (!wa.ok) {
      console.warn('[phone-link] WhatsApp check failed:', wa.status, wa.error)
      return fail(MSG.waDown, 503)
    }
    if (wa.onWhatsApp) return fail(MSG.badCode, 400, { codeRequired: true })
    verified = false
  }

  const profile = await prisma.profile.update({
    where: { id: current.id },
    data: { phone, phoneVerifiedAt: verified ? new Date() : null },
  })
  return Response.json({ user: userJson(profile) })
}
