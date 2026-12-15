import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/prisma'
import { blockedFor, clearAttempts, clientIp, recordAttempt, tooManyAttempts } from '@/lib/rate-limit'
import { MSG, phoneOf, profilesWithPhone, type PhoneProfile } from '@/lib/phone-auth-server'
import { pickPhoneAccount } from '@/lib/phone-login-rules'

// Password sign-in shared by the web and mobile login routes, with attempt limiting: 5 wrong
// passwords for one account from one address, or 30 from one address across accounts, lock that
// combination out for 15 minutes.

const WINDOW_MS = 15 * 60 * 1000
const PER_ACCOUNT = 5
const PER_ADDRESS = 30

type Profile = NonNullable<Awaited<ReturnType<typeof prisma.profile.findUnique>>>
export type LoginResult = { profile: Profile } | { error: Response }

export async function passwordLogin(req: Request, rawEmail: unknown, password: unknown): Promise<LoginResult> {
  if (typeof rawEmail !== 'string' || typeof password !== 'string' || !rawEmail.trim() || !password) {
    return { error: Response.json({ error: 'Email and password required' }, { status: 400 }) }
  }
  const email = rawEmail.trim()
  const ip = clientIp(req)
  const accountKey = `login:${email.toLowerCase()}:${ip}`
  const addressKey = `login-ip:${ip}`

  const wait = Math.max(blockedFor(accountKey, PER_ACCOUNT), blockedFor(addressKey, PER_ADDRESS))
  if (wait > 0) return { error: tooManyAttempts(wait) }

  // Emails were stored as typed, so match exactly first and then ignoring case.
  const profile = await prisma.profile.findUnique({ where: { email } })
    ?? await prisma.profile.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } })

  const valid = profile?.password ? await bcrypt.compare(password, profile.password) : false
  if (!profile || !valid) {
    recordAttempt(accountKey, WINDOW_MS)
    recordAttempt(addressKey, WINDOW_MS)
    return { error: Response.json({ error: 'Invalid credentials' }, { status: 401 }) }
  }

  clearAttempts(accountKey)
  return { profile }
}

export type PhoneLoginResult = { profile: PhoneProfile } | { error: Response }

/**
 * Password sign-in by mobile number, with the same limits as by email (keyed on the number).
 * Every account with this number is tried (confirmed first, then newest) and the one whose
 * password matches is signed in, so an old duplicate can neither block nor take over the number.
 */
export async function phonePasswordLogin(req: Request, rawPhone: unknown, password: unknown): Promise<PhoneLoginResult> {
  if (typeof password !== 'string' || !password || rawPhone === undefined || rawPhone === null || rawPhone === '') {
    return { error: Response.json({ error: 'Mobile number and password required' }, { status: 400 }) }
  }
  const phone = phoneOf(rawPhone)
  if (!phone) return { error: Response.json({ error: MSG.badPhone }, { status: 400 }) }

  const ip = clientIp(req)
  const accountKey = `login-phone:${phone}:${ip}`
  const addressKey = `login-ip:${ip}`

  const wait = Math.max(blockedFor(accountKey, PER_ACCOUNT), blockedFor(addressKey, PER_ADDRESS))
  if (wait > 0) return { error: tooManyAttempts(wait) }

  const rows = await profilesWithPhone(phone)
  const profile = await pickPhoneAccount(rows, async (r) => (r.password ? bcrypt.compare(password, r.password) : false))
  if (!profile) {
    recordAttempt(accountKey, WINDOW_MS)
    recordAttempt(addressKey, WINDOW_MS)
    return { error: Response.json({ error: 'Wrong mobile number or password' }, { status: 401 }) }
  }

  clearAttempts(accountKey)
  return { profile }
}
