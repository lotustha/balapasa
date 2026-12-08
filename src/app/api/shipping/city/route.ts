import { blockedFor, recordAttempt, clientIp, tooManyAttempts } from '@/lib/rate-limit'
import { resolveAddress } from '@/lib/delivery/resolve-address-server'
import { cityChoicesOf } from '@/lib/delivery/quote'
import {
  MIN_CITY_CHARS, PIN_OUTSIDE_NEPAL, SHIPPING_LOOKUPS_PER_WINDOW, SHIPPING_LOOKUP_WINDOW_MS, pinInNepal, shippingLookupBucket,
} from '@/lib/delivery/quick-form'

// POST /api/shipping/city: the city an address resolves to, before a quote is possible (the
// mobile number is not in yet, or the address is still shorter than a quote needs). The checkout
// form shows it under the address field as soon as there is something to say. No cart, no prices
// and no partner is asked: only the resolver, the same one /api/shipping/quote uses.
//
//   in  { address, lat?, lng?, pick? }
//   out { resolved, city, needsArea }

// Counted in the quote route's bucket (shippingLookupBucket): the form asks one or the other.
const MAX_ADDRESS = 2000

const bad = (error: string) => Response.json({ error }, { status: 400 })
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

export async function POST(req: Request) {
  const ip = clientIp(req)
  if (ip !== 'unknown') {
    const key = shippingLookupBucket(ip)
    const wait = blockedFor(key, SHIPPING_LOOKUPS_PER_WINDOW)
    if (wait > 0) return tooManyAttempts(wait)
    recordAttempt(key, SHIPPING_LOOKUP_WINDOW_MS)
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
  // Checked before the map is asked about it, as /api/geocode/reverse checks its own range.
  if (pin && !pinInNepal(pin.lat, pin.lng)) return bad(PIN_OUTSIDE_NEPAL)
  // A pin alone says where: the address may still be empty.
  if (address.length < MIN_CITY_CHARS && !pin) return bad(`Enter at least ${MIN_CITY_CHARS} characters of the address`)

  const resolved = await resolveAddress(address, pin, typeof body.pick === 'string' && body.pick ? body.pick : undefined)
  return Response.json({ resolved: resolved.dest, city: resolved.city, needsArea: cityChoicesOf(resolved) })
}
