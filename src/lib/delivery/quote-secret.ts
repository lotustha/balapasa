// The keys delivery tokens are signed with: derived from JWT_SECRET, so the session secret
// itself never signs anything else. /api/shipping/quote signs quotes with quoteSecret() and
// /api/orders verifies; the checkout page verifies prefill links with prefillSecret().
// Pure apart from node:crypto: unit tests load it directly.

import { createHmac } from 'node:crypto'

export const QUOTE_SECRET_LABEL = 'delivery-quote'
export const PREFILL_SECRET_LABEL = 'delivery-prefill'

/**
 * HMAC-SHA256(JWT_SECRET, label) in hex. Like src/lib/auth.ts, a missing JWT_SECRET fails loudly
 * in production and uses the development-only value elsewhere.
 */
export function derivedSecret(label: string, env: Record<string, string | undefined> = process.env): string {
  let base = env.JWT_SECRET
  if (!base) {
    if (env.NODE_ENV === 'production') throw new Error('JWT_SECRET is not set')
    base = 'development-only-secret-not-for-production'
  }
  return createHmac('sha256', base).update(label, 'utf8').digest('hex')
}

/** HMAC-SHA256(JWT_SECRET, 'delivery-quote') in hex. */
export function quoteSecret(env: Record<string, string | undefined> = process.env): string {
  return derivedSecret(QUOTE_SECRET_LABEL, env)
}

/** HMAC-SHA256(JWT_SECRET, 'delivery-prefill') in hex. */
export function prefillSecret(env: Record<string, string | undefined> = process.env): string {
  return derivedSecret(PREFILL_SECRET_LABEL, env)
}
