import { prisma } from '@/lib/prisma'
import { blockedFor, clientIp, recordAttempt, tooManyAttempts } from '@/lib/rate-limit'
import { actOnVendorOrder } from '@/lib/vendor-orders/actions'
import { phoneDigits } from '@/lib/vendor-orders/split'

// A guest cancels a seller's order from the tracking page with the exact order code and the whole
// phone number of the order. A house order, a wrong phone and an unknown code all answer the same
// 404. Two brakes, since this form needs no sign-in: at most 10 requests per network address in 10
// minutes, and after 5 wrong phone numbers for one order the form stops working for that order.
// No switch is read: an order that exists can be cancelled whatever the switches say.

const WINDOW_MS = 10 * 60_000
const PER_ADDRESS = 10
const MAX_TRIES = 5
const NO_MATCH = 'No order matches that code and phone number.'
const LOCKED = 'This order can no longer be cancelled here. Sign in, or contact the seller.'

export async function POST(req: Request) {
  const key = `track-cancel:${clientIp(req)}`
  const wait = blockedFor(key, PER_ADDRESS)
  if (wait > 0) return tooManyAttempts(wait)
  recordAttempt(key, WINDOW_MS)

  let body: { code?: unknown; phone?: unknown }
  try { body = await req.json() } catch { body = {} }
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : ''
  const digits = phoneDigits(body.phone)
  if (!code || code.length > 40) return Response.json({ error: NO_MATCH }, { status: 404 })

  // any-order: a seller's order by its exact code only; a house order is answered as unknown
  const order = await prisma.order.findFirst({
    where: { orderCode: code, NOT: { shopId: null } },
    select: { id: true, phone: true, vendorOrder: { select: { guestCancelTries: true } } },
  })
  if (!order?.vendorOrder) return Response.json({ error: NO_MATCH }, { status: 404 })
  if (order.vendorOrder.guestCancelTries >= MAX_TRIES) return Response.json({ error: LOCKED }, { status: 423 })

  const whole = phoneDigits(order.phone)
  if (digits.length < 10 || whole.length < 10 || digits !== whole) {
    await prisma.$executeRaw`UPDATE vendor_orders SET guest_cancel_tries = guest_cancel_tries + 1, updated_at = ${new Date()} WHERE order_id = ${order.id}`
    return Response.json({ error: NO_MATCH }, { status: 404 })
  }

  const r = await actOnVendorOrder(order.id, 'customer-cancel', { actor: 'customer', profileId: null })
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status })
  return Response.json({ ok: true, stage: r.stage })
}
