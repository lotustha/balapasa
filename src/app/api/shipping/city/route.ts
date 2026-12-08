import { blockedFor, recordAttempt, clientIp, tooManyAttempts } from '@/lib/rate-limit'
import { resolveAddress } from '@/lib/delivery/resolve-address-server'
import { cityChoicesOf } from '@/lib/delivery/quote'
import { MIN_CITY_CHARS } from '@/lib/delivery/quick-form'

// POST /api/shipping/city: the city an address resolves to, before a quote is possible (the
// mobile number is not in yet, or the address is still shorter than a quote needs). The checkout
// form shows it under the address field as soon as there is something to say. No cart, no prices
// and no partner is asked: only the resolver, the same one /api/shipping/quote uses.
//
//   in  { address, lat?, lng?, pick? }
//   out { resolved, city, needsArea }

// The form asks after every pause in typing and one mobile-carrier address is shared by many
// customers: the limit stops a script, not a shopper. Kept apart from the quote's own bucket.
const LOOKUPS_PER_WINDOW = 300
const WINDOW_MS = 5 * 60 * 1000
const MAX_ADDRESS = 2000

const bad = (error: string) => Response.json({ error }, { status: 400 })
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

export async function POST(req: Request) {
  const ip = clientIp(req)
  if (ip !== 'unknown') {
    const key = `shipping-city:${ip}`
    const wait = blockedFor(key, LOOKUPS_PER_WINDOW)
    if (wait > 0) return tooManyAttempts(wait)
    recordAttempt(key, WINDOW_MS)
  }

  let body: Record<string, unknown>
  try {
    const parsed = await req.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return bad('Invalid request')
    body = parsed as Record<string, unknown>
  } catch {
    return bad('Invalid request')
  }

  const address = typeof body.address === 'string' ? body.address.trim().slice(0, MAX_ADDRESS) : ''
  const lat = num(body.lat), lng = num(body.lng)
  const pin = lat !== undefined && lng !== undefined ? { lat, lng } : undefined
  // A pin alone says where: the address may still be empty.
  if (address.length < MIN_CITY_CHARS && !pin) return bad(`Enter at least ${MIN_CITY_CHARS} characters of the address`)

  const resolved = await resolveAddress(address, pin, typeof body.pick === 'string' && body.pick ? body.pick : undefined)
  return Response.json({ resolved: resolved.dest, city: resolved.city, needsArea: cityChoicesOf(resolved) })
}
