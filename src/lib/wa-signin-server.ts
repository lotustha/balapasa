// Server side of "Continue with WhatsApp" on the website (rules in wa-signin-rules.ts). A request row
// ties three things together: the browser that asked (an httpOnly cookie), the number that sent the
// request code from WhatsApp, and the link and 6 digits sent back to that number.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { after, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import type { WaLogin } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { AUTH_COOKIE, cookieOptions, signToken } from '@/lib/auth'
import { normaliseNepalMobile } from '@/lib/delivery/phone'
import { newLinkCode } from '@/lib/chat-link'
import { newCode, placeholderEmail } from '@/lib/phone-auth'
import { cleanName, linkTaken } from '@/lib/phone-login-rules'
import { blockedFor, recordAttempt } from '@/lib/rate-limit'
import { codeSecret, fail, findProfile, isUniqueConflict, profilesWithPhone, waSendCode, type PhoneProfile } from '@/lib/phone-auth-server'
import { customerKey, type ChatInBody } from '@/lib/chat-bot/wa-rules'
import { siteUrl } from '@/lib/chat-bot/senders'
import { EXPIRED_REPLY, REFUSED, SIGNIN_MAX_TRIES, SIGNIN_TTL_MS, signInDecision, signInMessage } from './wa-signin-rules'

const COOKIE = 'bp-wa-signin'
const MIN = 60_000

const sha = (s: string): string => createHash('sha256').update(s).digest('hex')
const pinHash = (rowId: string, pin: string): string => createHmac('sha256', codeSecret()).update(`web:${rowId}:${pin}`).digest('hex')

function browserCookie(res: NextResponse, secret: string): void {
  res.cookies.set(COOKIE, secret, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 30 * 60 })
}

async function browserRow(): Promise<WaLogin | null> {
  const secret = (await cookies()).get(COOKIE)?.value
  return secret ? prisma.waLogin.findFirst({ where: { browserHash: sha(secret), expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } }) : null
}

/** A new request for this browser; the answer carries its code (not a secret: it signs nobody in). */
export async function startSignIn(answer: (code: string) => object): Promise<NextResponse> {
  const now = Date.now()
  await prisma.waLogin.deleteMany({ where: { expiresAt: { lt: new Date(now - 24 * 60 * MIN) } } })
  const secret = randomBytes(32).toString('base64url')
  const code = newLinkCode(randomBytes(6))
  await prisma.waLogin.create({ data: { code, browserHash: sha(secret), expiresAt: new Date(now + SIGNIN_TTL_MS) } })
  const res = NextResponse.json(answer(code))
  browserCookie(res, secret)
  return res
}

/**
 * "Sign in BP-XXXXXX" arrived on WhatsApp. Answers that number, once, with the link and the digits.
 * The message is not put in the chat (staff and a linked website chat read it); only a plain line is,
 * so a later "ok" is not taken as the answer to an order summary above it.
 */
export async function signInFromWhatsApp(body: ChatInBody, code: string): Promise<void> {
  const phone = body.phone ? normaliseNepalMobile(body.phone) : null
  if (!phone) {
    console.warn('[wa-signin] request from a chat without a Nepal mobile number')
    return
  }
  const key = `wa-signin:${phone}`
  if (blockedFor(key, 5) > 0) return
  recordAttempt(key, 15 * MIN)

  const row = await prisma.waLogin.findUnique({ where: { code } })
  if (row?.sentAt) return // a repeat delivery, or somebody else's request
  const now = new Date()
  if (!row || row.expiresAt <= now) {
    after(() => waSendCode(phone, EXPIRED_REPLY).then(() => {}))
    return
  }
  const pin = newCode()
  const token = randomBytes(32).toString('base64url')
  const claimed = await prisma.waLogin.updateMany({
    where: { id: row.id, sentAt: null },
    data: {
      sentAt: now, phone, name: cleanName(body.name), pinHash: pinHash(row.id, pin), linkHash: sha(token),
      expiresAt: new Date(now.getTime() + SIGNIN_TTL_MS),
    },
  })
  if (claimed.count === 0) return
  const conv = await prisma.conversation.findUnique({
    where: { platform_customerId: { platform: 'WHATSAPP', customerId: customerKey(body.phone, body.jid) } }, select: { id: true },
  })
  if (conv) {
    await prisma.message.create({ data: { conversationId: conv.id, direction: 'OUT', sender: 'BOT', content: 'Website sign-in link sent.', status: 'SENT', createdAt: new Date() } })
  }
  const site = await siteUrl()
  // Paced sends take seconds and the helper is waiting for our answer.
  after(async () => {
    const sent = await waSendCode(phone, signInMessage(pin, token, site))
    if (sent.ok) return
    console.warn('[wa-signin] not sent', sent.status, sent.error)
    // Unless it may have arrived all the same (504), sending the message again may try again.
    if (sent.status !== 504) await prisma.waLogin.updateMany({ where: { id: row.id, usedAt: null }, data: { sentAt: null, pinHash: null, linkHash: null } })
  })
}

/** The digits, typed in the browser that asked. */
export async function finishWithPin(pin: string | null): Promise<Response> {
  const wrong = () => fail('Wrong or expired code', 400)
  const row = await browserRow()
  if (!pin || !row?.pinHash || row.usedAt) return wrong()
  // Every try is reserved before the compare, so guesses sent together cannot get more than the limit.
  const tried = await prisma.waLogin.updateMany({ where: { id: row.id, usedAt: null, attempts: { lt: SIGNIN_MAX_TRIES } }, data: { attempts: { increment: 1 } } })
  const a = Buffer.from(row.pinHash), b = Buffer.from(pinHash(row.id, pin))
  if (tried.count === 0 || a.length !== b.length || !timingSafeEqual(a, b)) return wrong()
  return finish(row, null)
}

async function linkRow(token: unknown): Promise<WaLogin | null> {
  if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) return null
  const row = await prisma.waLogin.findUnique({ where: { linkHash: sha(token) } })
  return row && !row.usedAt && row.expiresAt > new Date() ? row : null
}

/** The last digits of the number a link belongs to, so a person sees whose account they are opening. */
export async function linkEnding(token: unknown): Promise<string | null> {
  return (await linkRow(token))?.phone?.slice(-3) ?? null
}

/** The private link, after a person pressed Sign in on its page. */
export async function finishWithLink(token: unknown): Promise<Response> {
  const row = await linkRow(token)
  if (!row) return fail('This link has expired or was already used. Start again from the sign-in page.', 400)
  return finish(row, randomBytes(32).toString('base64url'))
}

/** `secret`: a new browser cookie for the row, when this may be another browser than the one that asked. */
async function finish(row: WaLogin, secret: string | null): Promise<Response> {
  const phone = row.phone
  const used = await prisma.waLogin.updateMany({
    where: { id: row.id, usedAt: null }, data: { usedAt: new Date(), ...(secret ? { browserHash: sha(secret) } : {}) },
  })
  if (used.count === 0 || !phone) return fail('Wrong or expired code', 400)

  const rows = await profilesWithPhone(phone)
  const members = rows.length ? await prisma.vendorMember.findMany({ where: { profileId: { in: rows.map((r) => r.id) } }, select: { profileId: true } }) : []
  const decision = signInDecision(rows, new Set(members.map((m) => m.profileId)))
  if (decision.do === 'sign-in') return signedIn(decision.account)
  let why: keyof typeof REFUSED = decision.do === 'refuse' ? decision.why : 'unclear'
  if (decision.do === 'create') {
    try {
      return await signedIn(await prisma.profile.create({
        data: { email: placeholderEmail(phone), name: row.name, phone, role: 'CUSTOMER', phoneVerifiedAt: new Date() },
      }))
    } catch (e) {
      if (!isUniqueConflict(e)) throw e
      why = 'unclear'
    }
  }
  const res = NextResponse.json({ error: REFUSED[why], usePassword: true }, { status: 409 })
  if (secret) browserCookie(res, secret)
  return res
}

async function signedIn(p: Pick<PhoneProfile, 'id' | 'email' | 'role' | 'name' | 'sessionVersion'>): Promise<NextResponse> {
  const token = await signToken({ sub: p.id, email: p.email, role: p.role, name: p.name ?? undefined, sv: p.sessionVersion })
  const res = NextResponse.json({ ok: true })
  res.cookies.set(AUTH_COOKIE, token, cookieOptions(token))
  res.cookies.delete(COOKIE)
  return res
}

/**
 * After a normal sign-in in a browser that has just proven a number: the account gets that number
 * confirmed, when it is the number already on it and no other account has it confirmed.
 */
export async function confirmProvenNumber(userId: string): Promise<boolean> {
  const row = await browserRow()
  if (!row?.usedAt || !row.phone) return false
  const profile = await findProfile(userId)
  if (!profile?.phone || normaliseNepalMobile(profile.phone) !== row.phone) return false
  if (linkTaken(await profilesWithPhone(row.phone), userId)) return false
  await prisma.profile.updateMany({ where: { id: userId, phone: profile.phone, phoneVerifiedAt: null }, data: { phoneVerifiedAt: new Date() } })
  await prisma.waLogin.deleteMany({ where: { id: row.id } })
  return true
}
