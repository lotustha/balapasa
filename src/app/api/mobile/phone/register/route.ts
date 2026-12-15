import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/prisma'
import { attributeReferral } from '@/lib/referral'
import { isPlaceholderEmail, placeholderEmail } from '@/lib/phone-auth'
import { cleanCode, cleanName, signupTaken } from '@/lib/phone-login-rules'
import {
  MSG, chargeLookup, chargeRequest, consumeCode, fail, isUniqueConflict, phoneOf, profilesWithPhone, readBody, signInResponse,
} from '@/lib/phone-auth-server'
import { waOnWhatsApp } from '@/lib/wa-bot'

// POST { phone, name, password, code?, referralCode? } → a customer account for this number.
// A number on WhatsApp must bring the code from /api/mobile/phone/code (purpose signup) and is
// saved confirmed; a number not on WhatsApp is saved unconfirmed. 200 { token, user } signed in.
export async function POST(req: Request) {
  const body = await readBody(req)
  const limitedIp = chargeRequest(req, 'register')
  if (limitedIp) return limitedIp
  const phone = phoneOf(body.phone)
  if (!phone) return fail(MSG.badPhone, 400)
  const name = cleanName(body.name)
  if (!name) return fail(MSG.badName, 400)
  const password = body.password
  if (typeof password !== 'string' || password.length < 8) return fail(MSG.shortPassword, 400)

  if (signupTaken(await profilesWithPhone(phone), isPlaceholderEmail)) return fail(MSG.taken, 409)

  const code = cleanCode(body.code)
  let verified: boolean
  if (body.code !== undefined && body.code !== null && body.code !== '') {
    // A right code proves the number is on WhatsApp and is theirs; no need to ask WhatsApp.
    const bad = await consumeCode(req, phone, 'signup', code)
    if (bad) return bad
    verified = true
  } else {
    // Without a code WhatsApp is asked, so this counts like sending a code.
    const limited = chargeLookup(req, 'register', phone)
    if (limited) return limited
    const wa = await waOnWhatsApp(phone)
    if (!wa.ok) {
      console.warn('[phone-register] WhatsApp check failed:', wa.status, wa.error)
      return fail(MSG.waDown, 503)
    }
    if (wa.onWhatsApp) return fail(MSG.badCode, 400, { codeRequired: true })
    verified = false
  }

  let profile
  try {
    profile = await prisma.profile.create({
      data: {
        email: placeholderEmail(phone),
        password: await bcrypt.hash(password, 12),
        name,
        phone,
        role: 'CUSTOMER',
        phoneVerifiedAt: verified ? new Date() : null,
      },
    })
  } catch (e) {
    // The placeholder email is unique: a second sign-up for the same number in a race lands here.
    if (isUniqueConflict(e)) return fail(MSG.taken, 409)
    throw e
  }

  await attributeReferral(profile.id, typeof body.referralCode === 'string' ? body.referralCode : null).catch(() => {})
  return signInResponse(profile)
}
