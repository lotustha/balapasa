import { NextRequest } from 'next/server'
import { requireRole } from '@/lib/auth'
import { pickupState, requestPickup } from '@/lib/delivery/pickup'
import { summarisePickup } from '@/lib/delivery/pickup-rules'
import type { ProviderKey } from '@/lib/delivery/types'

// "Request pickup" for every delivery partner of an account (no shopId = the house account).
// ADMIN only, as the middleware already requires for /api/admin/logistics/* (admin-access.ts).
//   GET  ?shopId=   { partners: [{ provider, label, waitingCount, lastRequestedAt, automatic,
//                     sendsRequest, address? }], totalWaiting }   one row per active partner
//   POST { provider?, shopId?, force? } -> { results, totalWaiting, allAutomatic, ok, message }
//                     no provider = every active partner that has parcels waiting
// A refusal (nothing waiting, asked under 30 minutes ago) or a partner error is a result with
// ok:false and its message, never a thrown 500.

const shopOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const PROVIDERS: ProviderKey[] = ['PATHAO', 'PICKNDROP', 'HELLOSERVICE']
const providerOf = (v: unknown): ProviderKey | undefined => PROVIDERS.find(p => p === v)

export async function GET(req: NextRequest) {
  const auth = await requireRole('ADMIN')
  if ('error' in auth) return auth.error
  try {
    const partners = await pickupState(shopOf(req.nextUrl.searchParams.get('shopId')))
    return Response.json({
      partners: partners.map(p => ({ ...p, lastRequestedAt: p.lastRequestedAt?.toISOString() ?? null })),
      totalWaiting: partners.reduce((n, p) => n + p.waitingCount, 0),
    })
  } catch {
    return Response.json({ error: 'DB unavailable' }, { status: 503 })
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireRole('ADMIN')
  if ('error' in auth) return auth.error
  const body = await req.json().catch(() => ({})) as { provider?: unknown; shopId?: unknown; force?: unknown }
  if (body.provider !== undefined && body.provider !== null && !providerOf(body.provider)) {
    return Response.json({ error: 'Unknown delivery partner' }, { status: 400 })
  }
  try {
    const { results } = await requestPickup({
      provider: providerOf(body.provider),
      shopId: shopOf(body.shopId),
      force: body.force === true,
      actor: auth.user.name || auth.user.email,
    })
    return Response.json({ results, ...summarisePickup(results) })
  } catch {
    return Response.json({ error: 'DB unavailable' }, { status: 503 })
  }
}
