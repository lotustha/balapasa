// Prisma side of mobile-number sign-in: finding accounts by number, issuing and consuming one-time
// codes, rate limits, and the signed-in response every sign-in route returns.
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { signToken, AUTH_COOKIE, cookieOptions } from '@/lib/auth'
import { normaliseNepalMobile } from '@/lib/delivery/phone'
import { CODE_MAX_TRIES, CODE_TTL_MS, checkCode, hashCode, newCode, publicEmail, type CodePurpose } from '@/lib/phone-auth'
import { blockedFor, clientIp, recordAttempt, tooManyAttempts } from '@/lib/rate-limit'
import { isUniqueConflict } from '@/lib/app-chat'
import { codeSubject } from '@/lib/phone-login-rules'
import { HourlyCap } from '@/lib/hourly-cap'
import { waOnWhatsApp, waSendLinked } from '@/lib/wa-bot'

export { isUniqueConflict }

export const MSG = {
  badPhone: 'Enter a valid mobile number (98XXXXXXXX)',
  taken: 'This number already has an account. Sign in instead.',
  noAccount: 'No account uses this number.',
  waDown: 'Could not send the code on WhatsApp right now. Try again in a minute.',
  notOnWhatsApp: 'This number is not on WhatsApp. Sign in with email, or contact us.',
  badCode: 'Wrong or expired code',
  badName: 'Enter your name (up to 80 characters)',
  shortPassword: 'Password must be at least 8 characters',
  signInFirst: 'Sign in first',
} as const

export const fail = (error: string, status: number, extra: Record<string, unknown> = {}) =>
  Response.json({ error, ...extra }, { status })

/** Request body as an object, or {} when it is not JSON. */
export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const body = await req.json().catch(() => null)
  return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
}

export function phoneOf(x: unknown): string | null {
  return typeof x === 'string' || typeof x === 'number' ? normaliseNepalMobile(String(x)) : null
}

// Codes are hashed with the session secret. Like auth.ts: required in production, a fixed
// development value otherwise.
export function codeSecret(): string {
  const value = process.env.JWT_SECRET
  if (!value) {
    if (process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET is not set')
    return 'development-only-secret-not-for-production'
  }
  return value
}

const PROFILE_SELECT = {
  id: true, email: true, name: true, role: true, phone: true, password: true,
  phoneVerifiedAt: true, createdAt: true, sessionVersion: true,
} as const

export type PhoneProfile = NonNullable<Awaited<ReturnType<typeof findProfile>>>

function findProfile(id: string) {
  return prisma.profile.findUnique({ where: { id }, select: PROFILE_SELECT })
}

export { findProfile }

/**
 * Every account whose stored phone is this number, however it was typed (+977, spaces, dashes):
 * narrowed in the database by the last 8 digits (separators dropped), then compared normalised.
 */
export async function profilesWithPhone(phone: string): Promise<PhoneProfile[]> {
  const ids = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM profiles WHERE regexp_replace(phone, '[^0-9]', '', 'g') LIKE ${`%${phone.slice(-8)}`}
    ORDER BY created_at DESC LIMIT 50`
  if (ids.length === 0) return []
  const rows = await prisma.profile.findMany({
    where: { id: { in: ids.map(r => r.id) } },
    select: PROFILE_SELECT,
    orderBy: { createdAt: 'desc' },
  })
  return rows.filter(r => r.phone !== null && normaliseNepalMobile(r.phone) === phone)
}

// ── Rate limits ──────────────────────────────────────────────────────────────

const MIN = 60_000
// Sending codes (and any WhatsApp "is this number on WhatsApp" check): 3 per number per 15 min,
// 10 per address per hour. Counted before the lookup, so the routes cannot map numbers.
const SEND = { phone: 3, phoneWindow: 15 * MIN, ip: 10, ipWindow: 60 * MIN }
// Checking codes: 10 wrong per address per 15 min.
const VERIFY = { ip: 10, window: 15 * MIN }

/**
 * Counts one WhatsApp lookup for `phone` from this request against `bucket` ('code', 'register' or
 * 'link'), or returns the 429 to answer when the number or address is over its limit.
 */
export function chargeLookup(req: Request, bucket: string, phone: string): Response | null {
  const ip = clientIp(req)
  const phoneKey = `phone-${bucket}:${phone}`
  const ipKey = `phone-${bucket}-ip:${ip}`
  const wait = Math.max(blockedFor(phoneKey, SEND.phone), blockedFor(ipKey, SEND.ip))
  if (wait > 0) return tooManyAttempts(wait)
  recordAttempt(phoneKey, SEND.phoneWindow)
  recordAttempt(ipKey, SEND.ipWindow)
  return null
}

// Every register, reset and link request, per address: 20 an hour. Counted before any profile
// lookup, so "number taken" and "no account" answers cannot be probed without limit.
const REQUESTS = { ip: 20, window: 60 * MIN }

/** Counts this request against `bucket` for its address, or returns the 429 to answer. */
export function chargeRequest(req: Request, bucket: string): Response | null {
  const ipKey = `phone-${bucket}-req-ip:${clientIp(req)}`
  const wait = blockedFor(ipKey, REQUESTS.ip)
  if (wait > 0) return tooManyAttempts(wait)
  recordAttempt(ipKey, REQUESTS.window)
  return null
}

// ── WhatsApp, capped for the whole process ───────────────────────────────────
// However many numbers and addresses are used, the linked WhatsApp number asks WhatsApp about at
// most 60 numbers and sends at most 30 codes an hour, so these routes cannot get it flagged.
const WA_LOOKUPS = new HourlyCap(60)
const WA_SENDS = new HourlyCap(30)

/** waOnWhatsApp under the hourly cap; over the cap it answers like a helper that is down (503). */
export async function waLookup(phone: string): ReturnType<typeof waOnWhatsApp> {
  if (!WA_LOOKUPS.take()) return { ok: false, status: 503, error: 'hourly WhatsApp lookup cap reached' }
  return waOnWhatsApp(phone)
}

/** Sends a code message under the hourly cap; over the cap it answers like a failed send (503). */
export async function waSendCode(phone: string, text: string): ReturnType<typeof waSendLinked> {
  if (!WA_SENDS.take()) return { ok: false, status: 503, error: 'hourly WhatsApp code-send cap reached' }
  return waSendLinked(`977${phone}@s.whatsapp.net`, text)
}

// ── Codes ────────────────────────────────────────────────────────────────────

/**
 * Replaces any code for this number and purpose with a new one. The plain code goes only to
 * WhatsApp. A 'link' code is bound to `userId`, the account that asked for it.
 */
export async function issueCode(phone: string, purpose: CodePurpose, userId?: string): Promise<{ id: string; code: string }> {
  const code = newCode()
  const codeHash = hashCode(code, codeSubject(phone, purpose, userId), purpose, codeSecret())
  const row = await prisma.$transaction(async (tx) => {
    await tx.phoneCode.deleteMany({ where: { phone, purpose } })
    return tx.phoneCode.create({
      data: { phone, purpose, codeHash, expiresAt: new Date(Date.now() + CODE_TTL_MS) },
      select: { id: true },
    })
  })
  return { id: row.id, code }
}

export async function dropCode(id: string): Promise<void> {
  await prisma.phoneCode.deleteMany({ where: { id } })
}

/**
 * Checks `code` for this number and purpose and, when right, marks it used (once: a second use in
 * a race fails). A 'link' code must be checked with the `userId` it was issued for. A wrong code counts a try on the code (the 5th wrong try kills it) and against
 * the address. Returns null on success, else the response to send.
 */
export async function consumeCode(
  req: Request, phone: string, purpose: CodePurpose, code: string | null, userId?: string,
): Promise<Response | null> {
  const ipKey = `phone-verify-ip:${clientIp(req)}`
  const wait = blockedFor(ipKey, VERIFY.ip)
  if (wait > 0) return tooManyAttempts(wait)
  if (!code) return fail(MSG.badCode, 400, { codeRequired: true })

  const row = await prisma.phoneCode.findFirst({
    where: { phone, purpose },
    orderBy: { createdAt: 'desc' },
    select: { id: true, codeHash: true, attempts: true, expiresAt: true, usedAt: true },
  })
  const now = new Date()
  const hash = hashCode(code, codeSubject(phone, purpose, userId), purpose, codeSecret())
  const result = checkCode(row, hash, now)

  // Every try is reserved before the code is compared, right or wrong: parallel guesses each take
  // a try and the 6th finds none left, so at most CODE_MAX_TRIES comparisons happen per code
  // however the requests are timed. (A compare-and-set on the attempts just read would lose
  // counts when guesses arrive together.)
  if ((result === 'ok' || result === 'wrong') && row) {
    const reserved = await prisma.phoneCode.updateMany({
      where: { id: row.id, usedAt: null, attempts: { lt: CODE_MAX_TRIES } },
      data: { attempts: { increment: 1 } },
    })
    if (reserved.count === 1 && result === 'ok') {
      const used = await prisma.phoneCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } })
      if (used.count === 1) return null
    }
  }
  recordAttempt(ipKey, VERIFY.window)
  return fail(MSG.badCode, 400)
}

// ── Signed-in response ───────────────────────────────────────────────────────

type ResponseProfile = Pick<PhoneProfile, 'id' | 'email' | 'name' | 'role' | 'phone' | 'phoneVerifiedAt' | 'sessionVersion'>

/** The app's user shape: a placeholder email shows as null; phoneVerified says the number was confirmed. */
export function userJson(p: ResponseProfile) {
  return {
    id: p.id,
    email: publicEmail(p.email),
    name: p.name,
    role: p.role,
    phone: p.phone,
    phoneVerified: p.phoneVerifiedAt !== null,
  }
}

/** `{ token, user, ...extra }` plus the auth cookie, as /api/mobile/auth answers. */
export async function signInResponse(p: ResponseProfile, extra: Record<string, unknown> = {}): Promise<NextResponse> {
  const token = await signToken({ sub: p.id, email: p.email, role: p.role, name: p.name ?? undefined, sv: p.sessionVersion })
  const res = NextResponse.json({ token, user: userJson(p), ...extra })
  res.cookies.set(AUTH_COOKIE, token, cookieOptions(token))
  return res
}
