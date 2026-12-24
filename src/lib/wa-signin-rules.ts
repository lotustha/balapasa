// Pure rules for "Continue with WhatsApp" on the website. No imports, so node --test reads it as is.
// The browser asks for a request code and the customer sends "Sign in BP-XXXXXX" from WhatsApp. That
// proves the number, but signs nobody in by itself: a stranger could have sent the customer that
// message to send. Only the private link or the 6 digits we answer with, used by a person, sign in.

export const SIGNIN_TTL_MS = 10 * 60_000
export const SIGNIN_MAX_TRIES = 5

const SIGNIN_RE = /^sign\s*in\s+(bp-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6})$/i

/** The upper-cased code from a whole "Sign in BP-XXXXXX" message, or null. */
export function parseSignIn(text: unknown): string | null {
  const m = typeof text === 'string' ? SIGNIN_RE.exec(text.trim()) : null
  return m ? m[1].toUpperCase() : null
}

export function signInUrl(botDigits: string, code: string): string {
  return `https://wa.me/${botDigits}?text=${encodeURIComponent(`Sign in ${code}`)}`
}

/** Our WhatsApp answer. The token sits after the "#", so it never reaches a server log or a link preview. */
export function signInMessage(pin: string, token: string, site: string): string {
  return [
    'Bala Pasa sign-in',
    `On this phone, open: ${site}/login/whatsapp#${token}`,
    `On a computer, type this code: ${pin}`,
    'Either one works once, for 10 minutes. Never share them, not even with us. If you did not ask to sign in, ignore this message.',
  ].join('\n\n')
}

export const EXPIRED_REPLY = 'That sign-in request has expired. Go back to the Bala Pasa website and tap Continue with WhatsApp again.'

export interface SignInAccount { id: string; role: string; phoneVerifiedAt: Date | null }
export type SignInDecision<T> = { do: 'create' } | { do: 'sign-in'; account: T } | { do: 'refuse'; why: 'staff' | 'unconfirmed' | 'unclear' }

/**
 * Which account a proven number opens. Only the one customer account that has this number confirmed;
 * staff and seller accounts never (`sellerIds`), and an account that merely has the number typed in is
 * never entered: its owner signs in as usual once, which confirms the number.
 */
export function signInDecision<T extends SignInAccount>(rows: readonly T[], sellerIds: ReadonlySet<string>): SignInDecision<T> {
  if (rows.length === 0) return { do: 'create' }
  const confirmed = rows.filter((r) => r.phoneVerifiedAt !== null)
  if (confirmed.length > 1) return { do: 'refuse', why: 'unclear' }
  if (confirmed.length === 0) return { do: 'refuse', why: 'unconfirmed' }
  const account = confirmed[0]
  return account.role !== 'CUSTOMER' || sellerIds.has(account.id) ? { do: 'refuse', why: 'staff' } : { do: 'sign-in', account }
}

export const REFUSED: Record<'staff' | 'unconfirmed' | 'unclear', string> = {
  staff: 'This account cannot sign in with WhatsApp. Use your email and password.',
  unconfirmed: 'Your number is already on an account. Sign in with that email and password once, and WhatsApp sign-in will work next time.',
  unclear: 'We could not match this number to one account. Sign in with your email and password, or contact us.',
}
