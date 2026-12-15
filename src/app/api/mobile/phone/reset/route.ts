import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/prisma'
import { cleanCode, pickResetAccount } from '@/lib/phone-login-rules'
import { placeholderEmail } from '@/lib/phone-auth'
import { MSG, chargeRequest, consumeCode, fail, phoneOf, profilesWithPhone, readBody, signInResponse } from '@/lib/phone-auth-server'

// POST { phone, code, password } → sets a new password on the customer account this number belongs
// to (confirmed, else a phone-only account; never an unconfirmed email account that merely has the
// number typed in) after a right code (purpose reset), and marks the number confirmed. 200 { token, user }.
// Staff and admin passwords are never changed here: such a number answers 404.
export async function POST(req: Request) {
  const body = await readBody(req)
  const limited = chargeRequest(req, 'reset')
  if (limited) return limited
  const phone = phoneOf(body.phone)
  if (!phone) return fail(MSG.badPhone, 400)
  const password = body.password
  if (typeof password !== 'string' || password.length < 8) return fail(MSG.shortPassword, 400)

  const account = pickResetAccount(await profilesWithPhone(phone), placeholderEmail(phone))
  if (!account) return fail(MSG.noAccount, 404)

  const bad = await consumeCode(req, phone, 'reset', cleanCode(body.code))
  if (bad) return bad

  const profile = await prisma.profile.update({
    where: { id: account.id },
    // The code just proved control of the number, so it counts as confirmed from now on.
    // The session version goes up, so sessions signed in with the old password cannot be refreshed.
    data: { password: await bcrypt.hash(password, 12), phoneVerifiedAt: new Date(), sessionVersion: { increment: 1 } },
  })
  return signInResponse(profile)
}
