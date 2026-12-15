import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/prisma'
import { cleanCode, pickResetAccount } from '@/lib/phone-login-rules'
import { MSG, consumeCode, fail, phoneOf, profilesWithPhone, readBody, signInResponse } from '@/lib/phone-auth-server'

// POST { phone, code, password } → sets a new password on the customer account with this number
// (the confirmed one, else the newest) after a right code (purpose reset). 200 { token, user }.
// Staff and admin passwords are never changed here: such a number answers 404.
export async function POST(req: Request) {
  const body = await readBody(req)
  const phone = phoneOf(body.phone)
  if (!phone) return fail(MSG.badPhone, 400)
  const password = body.password
  if (typeof password !== 'string' || password.length < 8) return fail(MSG.shortPassword, 400)

  const account = pickResetAccount(await profilesWithPhone(phone))
  if (!account) return fail(MSG.noAccount, 404)

  const bad = await consumeCode(req, phone, 'reset', cleanCode(body.code))
  if (bad) return bad

  const profile = await prisma.profile.update({
    where: { id: account.id },
    data: { password: await bcrypt.hash(password, 12) },
  })
  return signInResponse(profile)
}
