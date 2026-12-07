// How a Pick & Drop webhook post proves itself. Pure apart from node:crypto, so node --test can
// load it. Pick & Drop's dashboard has a "Webhook Secret" field but its doc does not say how the
// secret is sent, so two shapes are accepted:
//   - an HMAC-SHA256 of the raw body, hex, optionally prefixed `sha256=`, in one of SIGNATURE_HEADERS;
//   - the secret itself, in one of SECRET_HEADERS (compared in constant time).
// The route also records the names (never the values) of the post's non-standard headers, so the
// owner can see in settings how the secret arrives.

import crypto from 'node:crypto'

export const SIGNATURE_HEADERS = ['x-webhook-signature', 'x-pickndrop-signature', 'x-signature'] as const
export const SECRET_HEADERS = ['x-webhook-secret', 'x-pickndrop-secret', 'webhook-secret', 'x-api-secret'] as const

export interface PndWebhookCheck {
  /** A signature or secret header was sent. */
  present:  boolean
  /** One of them matched the stored secret. */
  verified: boolean
  /** The header that verified, else the first one present. */
  header:   string | null
}

const sha256 = (s: string) => crypto.createHash('sha256').update(s, 'utf8').digest()

function hmacMatches(raw: string, signature: string, secret: string): boolean {
  const cleaned = signature.trim().replace(/^sha256=/i, '').toLowerCase()
  const expected = crypto.createHmac('sha256', secret).update(raw, 'utf8').digest('hex')
  if (cleaned.length !== expected.length || !/^[0-9a-f]+$/.test(cleaned)) return false
  return crypto.timingSafeEqual(Buffer.from(cleaned, 'hex'), Buffer.from(expected, 'hex'))
}

/** Constant time whatever the lengths: both sides are hashed first. */
function plainMatches(value: string, secret: string): boolean {
  return crypto.timingSafeEqual(sha256(value.trim()), sha256(secret))
}

/** `get` reads a request header by its lower-case name. `secret` null or blank: nothing verifies. */
export function checkPndWebhook(raw: string, get: (name: string) => string | null, secret: string | null | undefined): PndWebhookCheck {
  const key = secret?.trim() || null
  let first: string | null = null
  for (const name of SIGNATURE_HEADERS) {
    const v = get(name)
    if (!v) continue
    first ??= name
    if (key && hmacMatches(raw, v, key)) return { present: true, verified: true, header: name }
  }
  for (const name of SECRET_HEADERS) {
    const v = get(name)
    if (!v) continue
    first ??= name
    if (key && plainMatches(v, key)) return { present: true, verified: true, header: name }
  }
  return { present: first !== null, verified: false, header: first }
}

// Standard HTTP, browser and proxy headers: not how a partner would send its secret.
const STANDARD = new Set([
  'host', 'user-agent', 'connection', 'keep-alive', 'via', 'forwarded', 'x-real-ip', 'true-client-ip',
  'traceparent', 'tracestate', 'baggage', 'sentry-trace', 'b3', 'x-request-id', 'x-amzn-trace-id',
  'cookie', 'origin', 'referer', 'pragma', 'cache-control', 'te', 'upgrade', 'expect', 'priority',
  'transfer-encoding', 'dnt', 'if-none-match', 'if-modified-since', 'x-powered-by',
])
const STANDARD_PREFIXES = ['content-', 'accept', 'x-forwarded-', 'cf-', 'cdn-', 'sec-', 'x-b3-', 'x-vercel-', 'x-middleware-', 'x-invoke-', 'next-']
const MAX_NAMES = 300

/** The non-standard header names of a post, lower case, sorted, comma-separated, at most 300 characters. */
export function webhookHeaderNames(names: Iterable<string>): string {
  const kept = [...new Set([...names].map(n => n.trim().toLowerCase()).filter(Boolean))]
    .filter(n => !STANDARD.has(n) && !STANDARD_PREFIXES.some(p => n.startsWith(p)))
    .sort()
  let out = ''
  for (const n of kept) {
    const next = out ? `${out},${n}` : n
    if (next.length > MAX_NAMES) break
    out = next
  }
  return out
}
