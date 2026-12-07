import { NextRequest } from 'next/server'
import { requireRole } from '@/lib/auth'
import { pickupState, requestPickup } from '@/lib/delivery/pickup'

// Ask Pick & Drop to collect the parcels booked with it that still wait at a shop.
//   GET  ?shopId=   { waitingCount, lastRequestedAt, address }   (no shopId = the house account)
//   POST { shopId?, force? }   -> requestPickup; 200 { ok, message, waitingCount, reason? }
// A refusal (nothing waiting, asked under 30 minutes ago) or a Pick & Drop error is ok:false with
// its message, never a thrown 500.

const shopOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

export async function GET(req: NextRequest) {
  const auth = await requireRole('MANAGER')
  if ('error' in auth) return auth.error
  try {
    const s = await pickupState(shopOf(req.nextUrl.searchParams.get('shopId')))
    return Response.json({ waitingCount: s.waitingCount, lastRequestedAt: s.lastRequestedAt?.toISOString() ?? null, address: s.address })
  } catch {
    return Response.json({ error: 'DB unavailable' }, { status: 503 })
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireRole('MANAGER')
  if ('error' in auth) return auth.error
  const body = await req.json().catch(() => ({})) as { shopId?: unknown; force?: unknown }
  try {
    const result = await requestPickup({
      shopId: shopOf(body.shopId),
      force: body.force === true,
      actor: auth.user.name || auth.user.email,
    })
    return Response.json(result)
  } catch {
    return Response.json({ error: 'DB unavailable' }, { status: 503 })
  }
}
