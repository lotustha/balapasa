import { createRemoteJWKSet, jwtVerify } from 'jose'
import { prisma } from '@/lib/prisma'
import { googleClaim, googleConfig, googleDecision, googleEmail, googleName } from '@/lib/phone-login-rules'
import { fail, isUniqueConflict, readBody, signInResponse } from '@/lib/phone-auth-server'

// POST { idToken } (a Google ID token from the app's Google sign-in) → 200 { token, user } signed
// in to the account with that email (matched ignoring case), or a new customer account.
// 503 when Google is not set up; 401 token not accepted; 403 a staff account.
// `passwordCleared: true` is added when an unconfirmed account's password was removed.
const GOOGLE_KEYS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com']

export async function POST(req: Request) {
  const config = googleConfig(process.env)
  if (!config.enabled) return fail('Google sign-in is not set up yet', 503)

  const { idToken } = await readBody(req)
  if (typeof idToken !== 'string' || !idToken) return fail('Google sign-in failed. Try again.', 400)

  let email: string | null
  let name: string | null
  try {
    const { payload } = await jwtVerify(idToken, GOOGLE_KEYS, { issuer: GOOGLE_ISSUERS, audience: config.audiences })
    email = googleEmail(payload)
    name = googleName(payload)
  } catch {
    return fail('Google sign-in failed. Try again.', 401)
  }
  if (!email) return fail('Google has not confirmed this email address.', 401)

  const find = () => prisma.profile.findUnique({ where: { email } })
    .then(p => p ?? prisma.profile.findFirst({ where: { email: { equals: email!, mode: 'insensitive' } } }))

  const existing = await find()
  const decision = googleDecision(existing)
  if (decision === 'refuse') return fail('This account cannot use Google sign-in. Sign in with your password.', 403)
  if (existing) return enter(existing)

  try {
    const created = await prisma.profile.create({
      data: { email, name, password: null, role: 'CUSTOMER', emailVerifiedAt: new Date() },
    })
    return signInResponse(created)
  } catch (e) {
    if (!isUniqueConflict(e)) throw e
    // Created in a race by another sign-in with the same email: use that one, by the same rules.
    const raced = await find()
    if (!raced || googleDecision(raced) !== 'sign-in') return fail('Google sign-in failed. Try again.', 409)
    return enter(raced)
  }
}

type Existing = NonNullable<Awaited<ReturnType<typeof prisma.profile.findUnique>>>

/**
 * Signs into an existing customer account. Google has just proved the email: an account whose
 * email was never confirmed (perhaps registered first by someone else) gets it confirmed and its
 * password removed, and the answer then carries `passwordCleared: true`.
 */
async function enter(profile: Existing): Promise<Response> {
  const claim = googleClaim(profile, new Date())
  if (!claim) return signInResponse(profile)
  const updated = await prisma.profile.update({ where: { id: profile.id }, data: claim.data })
  return signInResponse(updated, claim.passwordCleared ? { passwordCleared: true } : {})
}
