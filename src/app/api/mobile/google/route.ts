import { createRemoteJWKSet, jwtVerify } from 'jose'
import { prisma } from '@/lib/prisma'
import { googleConfig, googleDecision, googleEmail, googleName } from '@/lib/phone-login-rules'
import { fail, isUniqueConflict, readBody, signInResponse } from '@/lib/phone-auth-server'

// POST { idToken } (a Google ID token from the app's Google sign-in) → 200 { token, user } signed
// in to the account with that email (matched ignoring case), or a new customer account.
// 503 when Google is not set up; 401 token not accepted; 403 a staff account.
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

  let profile = await find()
  const decision = googleDecision(profile)
  if (decision === 'refuse') return fail('This account cannot use Google sign-in. Sign in with your password.', 403)
  if (decision === 'sign-in' && profile && profile.emailVerifiedAt === null) {
    // Google just proved this email. An unconfirmed account under it may have been registered by
    // someone else first: their password must not survive alongside the real owner.
    profile = await prisma.profile.update({
      where: { id: profile.id },
      data: { emailVerifiedAt: new Date(), password: null },
    })
  }
  if (decision === 'create') {
    try {
      profile = await prisma.profile.create({
        data: { email, name, password: null, role: 'CUSTOMER', emailVerifiedAt: new Date() },
      })
    } catch (e) {
      if (!isUniqueConflict(e)) throw e
      // Created in a race by another sign-in with the same email: use that one.
      profile = await find()
      if (!profile || googleDecision(profile) !== 'sign-in') return fail('Google sign-in failed. Try again.', 409)
    }
  }
  return signInResponse(profile!)
}
