// The website chat bubble's visitor: a signed-out visitor's thread is a Conversation with
// platform 'WEB' and customerId 'web:<id>', the id held only in an httpOnly cookie. Pure, no
// runtime imports, so node --test loads it: the phone normaliser (delivery/phone.ts) is passed in,
// as in delivery/hsn-booking.ts.

/** httpOnly, SameSite=Lax, Secure in production, path /, 180 days. The name in development. */
export const VISITOR_COOKIE = 'bp_chat'

/** In production `__Host-bp_chat`: the browser keeps it only if Secure, path / and no Domain. */
export function visitorCookieName(production: boolean): string {
  return production ? `__Host-${VISITOR_COOKIE}` : VISITOR_COOKIE
}
export const VISITOR_COOKIE_MAX_AGE = 180 * 24 * 60 * 60

/** Customer messages a minute per thread; posts per address in 10 minutes; new guest threads per address an hour. */
export const WEB_LIMITS = { perMinute: 20, perIp10Min: 30, newThreadsPerIpHour: 5 }

/** 32 lowercase hex characters from 16 random bytes. */
export function newVisitorId(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** The thread's customerId for a cookie value, or null when the value is not one we issue. */
export function visitorCustomerId(cookie: string | undefined): string | null {
  return typeof cookie === 'string' && /^[0-9a-f]{32}$/.test(cookie) ? `web:${cookie}` : null
}

/** A Nepali mobile number, digits only, or null. Pass delivery/phone.ts's normaliseNepalMobile. */
export function guestPhone(raw: unknown, normalise: (input: string) => string | null): string | null {
  return typeof raw === 'string' ? normalise(raw) : null
}
