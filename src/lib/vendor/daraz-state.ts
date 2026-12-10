// The `state` a Daraz connect carries through Daraz's authorize page and back to our callback.
// It says who started the connect (profile), for which vendor, and for which shop (null = make a
// new shop from the Daraz account). A random nonce in it must equal the nonce in an httpOnly
// cookie set by /api/daraz/connect, so a state copied out of one browser is useless in another.
//
// Same format as the delivery prefill token: base64url(JSON payload) + '.' + base64url(HMAC-SHA256
// (secret, first part)). The secret is derivedSecret(DARAZ_STATE_SECRET_LABEL). Valid 10 minutes.
// Pure apart from node:crypto, no project imports: unit tests load it directly.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const DARAZ_STATE_SECRET_LABEL = 'daraz-oauth'
export const DARAZ_STATE_TTL_MS = 10 * 60 * 1000
/** The cookie that holds the nonce between connect and callback. */
export const DARAZ_NONCE_COOKIE = 'daraz-oauth-nonce'

export interface DarazState {
  vendorId: string
  /** null: no shop yet, the callback creates one named after the Daraz account. */
  shopId: string | null
  profileId: string
  nonce: string
}

function sign(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body, 'utf8').digest('base64url')
}

export function newNonce(): string {
  return randomBytes(18).toString('base64url')
}

export function signState(s: DarazState, secret: string, now: Date): string {
  if (!secret) throw new Error('signState: no secret')
  if (!s.vendorId || !s.profileId || !s.nonce) throw new Error('signState: vendor, profile and nonce are required')
  const payload = { v: s.vendorId, s: s.shopId ?? null, p: s.profileId, n: s.nonce, exp: now.getTime() + DARAZ_STATE_TTL_MS }
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${body}.${sign(body, secret)}`
}

const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0

/** The state, or null for anything tampered, signed with another key, expired or malformed. */
export function verifyState(token: unknown, secret: string, now: Date): DarazState | null {
  if (typeof token !== 'string' || !secret || token.length > 2000) return null
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  const [body, given] = parts
  const a = Buffer.from(given, 'utf8')
  const b = Buffer.from(sign(body, secret), 'utf8')
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  let p: Record<string, unknown>
  try {
    p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!p || typeof p !== 'object' || typeof p.exp !== 'number' || now.getTime() > p.exp) return null
  if (!text(p.v) || !text(p.p) || !text(p.n) || !(p.s === null || text(p.s))) return null
  return { vendorId: p.v, shopId: p.s, profileId: p.p, nonce: p.n }
}

/** Whether the cookie's nonce is the state's, compared in constant time. */
export function nonceMatches(cookieNonce: unknown, state: DarazState): boolean {
  if (typeof cookieNonce !== 'string' || !cookieNonce) return false
  const a = Buffer.from(cookieNonce, 'utf8')
  const b = Buffer.from(state.nonce, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Remembers nonces already used, for as long as their state could still be valid. The callback
 * clears the cookie on every answer, so a browser cannot send a state twice; this also refuses a
 * replay that kept a copy of the cookie (within one server process: a restart forgets, and the
 * code Daraz issued works only once anyway).
 */
export function createNonceLedger(ttlMs = DARAZ_STATE_TTL_MS) {
  const used = new Map<string, number>()
  return {
    /** true the first time a nonce is seen, false after. */
    consume(nonce: string, now: Date): boolean {
      const t = now.getTime()
      for (const [n, at] of used) if (t - at > ttlMs) used.delete(n)
      if (used.has(nonce)) return false
      used.set(nonce, t)
      return true
    },
  }
}
