// Pure helpers for mobile-number sign-in: one-time codes and placeholder emails.
// No Prisma and no Next imports, so node --test reads this file as is.
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'

export const CODE_TTL_MS = 600_000
export const CODE_MAX_TRIES = 5

export type CodePurpose = 'signup' | 'reset' | 'link'

const PURPOSES: readonly string[] = ['signup', 'reset', 'link']

export function isCodePurpose(x: unknown): x is CodePurpose {
  return typeof x === 'string' && PURPOSES.includes(x)
}

/** A 6-digit, zero-padded code. `rand` (returns [0, 1)) is for tests. */
export function newCode(rand?: () => number): string {
  const n = rand ? Math.min(999_999, Math.floor(rand() * 1_000_000)) : randomInt(0, 1_000_000)
  return String(n).padStart(6, '0')
}

/** HMAC-SHA256 hex over `purpose:phone:code`, so a code only works for its own phone and purpose. */
export function hashCode(code: string, phone: string, purpose: CodePurpose, secret: string): string {
  // An empty or short key would leave the 10^6 codes trivially recoverable from a leaked row.
  if (!secret || secret.length < 16) throw new Error('hashCode needs a secret of 16+ characters')
  return createHmac('sha256', secret).update(`${purpose}:${phone}:${code}`).digest('hex')
}

const PLACEHOLDER = /^p\d{10}@phone\.invalid$/i

export function placeholderEmail(phone: string): string {
  return `p${phone}@phone.invalid`
}

export function isPlaceholderEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && PLACEHOLDER.test(email.trim())
}

/** The email to show a person: null when it is only our placeholder. */
export function publicEmail(email: string): string | null {
  return isPlaceholderEmail(email) ? null : email
}

/**
 * Emails people may not register or be given: anything at a `.invalid` domain, which is reserved
 * for our phone-only placeholders (and never receives mail). Case and surrounding spaces ignored.
 */
export function isReservedEmail(email: unknown): boolean {
  return typeof email === 'string' && /\.invalid$/i.test(email.trim())
}

export function codeMessage(code: string): string {
  return `Your Bala Pasa code is ${code}. It expires in 10 minutes. Do not share it with anyone.`
}

export type CodeCheck = 'ok' | 'wrong' | 'expired' | 'used' | 'missing' | 'locked'

export function checkCode(
  row: { codeHash: string; attempts: number; expiresAt: Date; usedAt: Date | null } | null,
  hash: string,
  now: Date,
): CodeCheck {
  if (!row) return 'missing'
  if (row.usedAt) return 'used'
  if (row.expiresAt.getTime() <= now.getTime()) return 'expired'
  if (row.attempts >= CODE_MAX_TRIES) return 'locked'
  const a = Buffer.from(row.codeHash, 'utf8')
  const b = Buffer.from(hash, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b) ? 'ok' : 'wrong'
}
