// Pure decision rules for mobile-number and Google sign-in. No imports, so node --test reads it as is.

/**
 * A row is the phone-only account for a number only when its email is exactly that number's
 * placeholder (`ownPlaceholder` = placeholderEmail(phone)), never merely the placeholder pattern:
 * a placeholder for another number says nothing about this one.
 */
export function isOwnPlaceholder(email: string, ownPlaceholder: string): boolean {
  return email.trim().toLowerCase() === ownPlaceholder.toLowerCase()
}

export interface PhoneAccount {
  id: string
  email: string
  role: string
  phoneVerifiedAt: Date | null
  createdAt: Date
}

/** Most bcrypt compares one phone sign-in may cost (each is ~250 ms at cost 12). */
export const MAX_LOGIN_CANDIDATES = 5

/** Accounts in the order a number picks them: confirmed first, then the newest. */
export function orderPhoneAccounts<T extends PhoneAccount>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    const av = a.phoneVerifiedAt ? 1 : 0
    const bv = b.phoneVerifiedAt ? 1 : 0
    if (av !== bv) return bv - av
    return b.createdAt.getTime() - a.createdAt.getTime()
  })
}

/**
 * The account a phone + password sign-in lands on: the first, in confirmed-then-newest order, whose
 * password matches. `matches` is asked at most MAX_LOGIN_CANDIDATES times. Null when none matches.
 */
export async function pickPhoneAccount<T extends PhoneAccount>(
  rows: readonly T[],
  matches: (row: T) => Promise<boolean>,
): Promise<T | null> {
  for (const row of orderPhoneAccounts(rows).slice(0, MAX_LOGIN_CANDIDATES)) {
    if (await matches(row)) return row
  }
  return null
}

/**
 * The account a password reset by phone changes: customer accounts only (a staff or admin password
 * is never reset this way), and only one that this number really belongs to: its number confirmed,
 * or the phone-only account for this very number (its exact placeholder email). An email account that merely has the number typed
 * in is never taken over. Confirmed first, else the newest. Null means "No account uses this number."
 */
export function pickResetAccount<T extends PhoneAccount>(rows: readonly T[], ownPlaceholder: string): T | null {
  return orderPhoneAccounts(rows.filter(r => r.role === 'CUSTOMER' && (r.phoneVerifiedAt !== null || isOwnPlaceholder(r.email, ownPlaceholder))))[0] ?? null
}

/**
 * What a code is bound to besides its purpose: the number, and for 'link' also the account that
 * asked, so a link code sent for one account cannot be used to link the number to another.
 */
export function codeSubject(phone: string, purpose: string, userId?: string | null): string {
  if (purpose !== 'link') return phone
  if (!userId) throw new Error('a link code needs the account id')
  return `${phone}:${userId}`
}

/**
 * Sign-up is refused when some account has this number confirmed, or an earlier phone-only sign-up
 * (placeholder email) holds it unconfirmed: one account per number.
 */
export function signupTaken(rows: readonly PhoneAccount[], ownPlaceholder: string): boolean {
  return rows.some(r => r.phoneVerifiedAt !== null || isOwnPlaceholder(r.email, ownPlaceholder))
}

/** Linking is refused only when another account has the number confirmed. */
export function linkTaken(rows: readonly PhoneAccount[], userId: string): boolean {
  return rows.some(r => r.id !== userId && r.phoneVerifiedAt !== null)
}

export type GoogleDecision = 'create' | 'sign-in' | 'refuse'

/** Google sign-in may only create or enter customer accounts; staff sign in with their password. */
export function googleDecision(existing: { role: string } | null): GoogleDecision {
  if (!existing) return 'create'
  return existing.role === 'CUSTOMER' ? 'sign-in' : 'refuse'
}

/**
 * What signing in with Google changes on an existing account. Google has just proved the email, so
 * an account whose email was never confirmed (perhaps registered first by someone else) gets the
 * email confirmed and its password removed; when a password was actually removed, the session
 * version goes up too, so sessions signed in with that password cannot be refreshed.
 * `passwordCleared` lets the app tell the person. Null when the email was already confirmed.
 */
export function googleClaim(
  p: { emailVerifiedAt: Date | null; password: string | null },
  now: Date,
): {
  data: { emailVerifiedAt: Date; password: null; sessionVersion?: { increment: 1 } }
  passwordCleared: boolean
} | null {
  if (p.emailVerifiedAt !== null) return null
  if (p.password === null) return { data: { emailVerifiedAt: now, password: null }, passwordCleared: false }
  return { data: { emailVerifiedAt: now, password: null, sessionVersion: { increment: 1 } }, passwordCleared: true }
}

export interface GoogleConfig {
  enabled: boolean
  audiences: string[]
  serverClientId: string | null
}

/** Google is on only when both the accepted client ids and the app's server client id are set. */
export function googleConfig(env: Record<string, string | undefined>): GoogleConfig {
  const audiences = (env.GOOGLE_OAUTH_CLIENT_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean)
  const serverClientId = env.GOOGLE_OAUTH_SERVER_CLIENT_ID?.trim() || null
  const enabled = audiences.length > 0 && serverClientId !== null
  return { enabled, audiences, serverClientId: enabled ? serverClientId : null }
}

/** The verified email from Google ID-token claims, or null when Google has not confirmed it. */
export function googleEmail(claims: Record<string, unknown>): string | null {
  if (claims.email_verified !== true) return null
  const email = typeof claims.email === 'string' ? claims.email.trim() : ''
  return email.includes('@') ? email : null
}

/** A display name from Google ID-token claims, capped like the sign-up form. */
export function googleName(claims: Record<string, unknown>): string | null {
  const name = typeof claims.name === 'string' ? claims.name.trim() : ''
  return name ? name.slice(0, 80) : null
}

/** Name for a new account: 1 to 80 characters after trimming, else null. */
export function cleanName(x: unknown): string | null {
  if (typeof x !== 'string') return null
  const name = x.trim()
  return name.length >= 1 && name.length <= 80 ? name : null
}

/** A typed code: exactly 6 digits (spaces dropped), else null. */
export function cleanCode(x: unknown): string | null {
  if (typeof x !== 'string') return null
  const code = x.replace(/\s/g, '')
  return /^\d{6}$/.test(code) ? code : null
}
