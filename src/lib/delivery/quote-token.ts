// A signed delivery quote. /api/shipping/quote hands one out per option; /api/orders verifies it
// and takes the charge, provider, option and destination from it instead of from the request.
//
// Format: base64url(JSON payload) + '.' + base64url(HMAC-SHA256(secret, first part)).
// The HMAC is over the encoded text itself, and the signature is compared as text, so any changed
// character fails (decoded bytes could ignore a changed trailing base64 character).
// Pure apart from node:crypto, no project imports: unit tests load it directly.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { Destination } from './types'

/** How long a quote holds when signQuote is given no exp. */
export const QUOTE_TTL_MS = 30 * 60 * 1000

export interface QuotePayload {
  provider: string
  optionId: string
  name: string
  /** What the partner quoted. */
  charge: number
  /** What the customer pays after applyDeliveryRules. */
  finalCharge: number
  dest: Destination
  /** hashItems() of the cart the quote was made for. */
  itemsHash: string
  /** Expiry, epoch milliseconds. */
  exp: number
}

export type VerifyResult = { ok: true; payload: QuotePayload } | { ok: false; reason: 'bad' | 'expired' }

function b64url(data: string | Buffer): string {
  return Buffer.from(data).toString('base64url')
}

function sign(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body, 'utf8').digest('base64url')
}

/** Signs a quote. Without `exp` (or a non-finite one) it expires QUOTE_TTL_MS after `now`. */
export function signQuote(
  payload: Omit<QuotePayload, 'exp'> & { exp?: number },
  secret: string,
  now: number = Date.now(),
): string {
  if (!secret) throw new Error('signQuote: no secret')
  const exp = typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp : now + QUOTE_TTL_MS
  const body = b64url(JSON.stringify({ ...payload, exp }))
  return `${body}.${sign(body, secret)}`
}

/** 'bad' for anything not signed with `secret` (checked first); 'expired' once `now` is past exp. */
export function verifyQuote(token: string, secret: string, now: number = Date.now()): VerifyResult {
  if (typeof token !== 'string' || !secret) return { ok: false, reason: 'bad' }
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: 'bad' }
  const [body, given] = parts
  const wanted = sign(body, secret)
  const a = Buffer.from(given, 'utf8')
  const b = Buffer.from(wanted, 'utf8')
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: 'bad' }
  let payload: QuotePayload
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch {
    return { ok: false, reason: 'bad' }
  }
  if (!payload || typeof payload !== 'object' || typeof payload.exp !== 'number') return { ok: false, reason: 'bad' }
  if (now > payload.exp) return { ok: false, reason: 'expired' }
  return { ok: true, payload }
}

/**
 * A short fingerprint of the cart's lines, the same whatever their order. A line bought from a store
 * offer adds the offer id as a fourth entry; a line without one is hashed exactly as before offers,
 * so tokens already issued and the Flutter apps (which send no offer) still match.
 */
export function hashItems(items: { productId: string; variantId?: string | null; quantity: number; offerId?: string | null }[]): string {
  const lines = items.map(i => JSON.stringify(
    i.offerId ? [i.productId, i.variantId ?? null, i.quantity, i.offerId] : [i.productId, i.variantId ?? null, i.quantity],
  )).sort()
  return createHash('sha256').update(lines.join('\n'), 'utf8').digest('base64url')
}
