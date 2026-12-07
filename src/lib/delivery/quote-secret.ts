// The key delivery quote tokens are signed with: derived from JWT_SECRET, so the session secret
// itself never signs anything else. /api/shipping/quote signs with it and /api/orders verifies.
// Pure apart from node:crypto: unit tests load it directly.

import { createHmac } from 'node:crypto'

export const QUOTE_SECRET_LABEL = 'delivery-quote'

/**
 * HMAC-SHA256(JWT_SECRET, 'delivery-quote') in hex. Like src/lib/auth.ts, a missing JWT_SECRET
 * fails loudly in production and uses the development-only value elsewhere.
 */
export function quoteSecret(env: Record<string, string | undefined> = process.env): string {
  let base = env.JWT_SECRET
  if (!base) {
    if (env.NODE_ENV === 'production') throw new Error('JWT_SECRET is not set')
    base = 'development-only-secret-not-for-production'
  }
  return createHmac('sha256', base).update(QUOTE_SECRET_LABEL, 'utf8').digest('hex')
}
