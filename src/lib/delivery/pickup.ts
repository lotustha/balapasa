// "Request pickup" for every delivery partner: ask each one to collect the parcels booked with it
// and still waiting at a shop (the house when shopId is null). Never done on booking, only by
// this explicit action. The WhatsApp assistant reuses requestPickup.
//
// Pick & Drop takes a real pickup request. Hello Service has no pickup call, so its adapter adds
// a "Ready for pickup" note to the waiting parcels. Pathao sends a rider at booking, so nothing
// is sent. lastPickupRequestAt is kept per partner account (LogisticsSettings.extra for the
// house, ShopCourierAccount.extra for a shop) for each partner that is contacted.

import { prisma } from '@/lib/prisma'
import { invalidateHsnCache, invalidatePndCache } from '@/lib/logistics-config'
import { getBusinessAddresses } from '@/lib/pickndrop'
import { providers } from './registry'
import { bookingTrackingId } from './booking-rules'
import {
  lastPickupRequestAt, pickupDecision, withPickupRequest, PICKUP_MODE,
  type PartnerPickupResult, type PickupRefusal,
} from './pickup-rules'
import type { DeliveryProvider, ProviderKey } from './types'

export type { PartnerPickupResult } from './pickup-rules'

const REFUSALS: Record<PickupRefusal, (label: string) => string> = {
  'nothing-waiting': label => `No ${label} parcel is waiting for pickup.`,
  'recently-requested': () => 'A pickup was requested less than 30 minutes ago.',
}

/** Tracking ids of this shop's orders booked with `key` and not yet handed over (CONFIRMED or PROCESSING). */
export async function waitingParcels(key: ProviderKey, shopId: string | null): Promise<string[]> {
  const legacy = key === 'PICKNDROP' ? [{ pndOrderId: { not: null } }] : key === 'PATHAO' ? [{ pathaoHash: { not: null } }] : []
  const rows = await prisma.order.findMany({
    where: {
      shopId,
      shippingProvider: key,
      OR: [{ carrierTrackingId: { not: null } }, ...legacy],
      status: { in: ['CONFIRMED', 'PROCESSING'] },
    },
    select: { shippingProvider: true, carrierTrackingId: true, pndOrderId: true, pathaoOrderId: true, pathaoHash: true },
    orderBy: { createdAt: 'asc' },
  })
  return rows.map(r => bookingTrackingId(key, r)).filter((id): id is string => !!id)
}

async function readExtra(key: ProviderKey, shopId: string | null): Promise<unknown> {
  if (shopId === null) return (await prisma.logisticsSettings.findUnique({ where: { provider: key } }))?.extra ?? null
  return (await prisma.shopCourierAccount.findUnique({ where: { shopId_provider: { shopId, provider: key } } }))?.extra ?? null
}

async function writeExtra(key: ProviderKey, shopId: string | null, extra: Record<string, unknown>): Promise<void> {
  const json = extra as object
  if (shopId === null) {
    await prisma.logisticsSettings.upsert({ where: { provider: key }, create: { provider: key, extra: json }, update: { extra: json } })
  } else {
    await prisma.shopCourierAccount.update({ where: { shopId_provider: { shopId, provider: key } }, data: { extra: json } })
  }
  if (key === 'PICKNDROP') invalidatePndCache()
  if (key === 'HELLOSERVICE') invalidateHsnCache()
}

/** The partners on for this account that have a pickup action. */
async function activePartners(shopId: string | null): Promise<DeliveryProvider[]> {
  const on = await Promise.all(providers.map(async p => (p.requestPickup && (await p.isActive({ shopId })) ? p : null)))
  return on.filter((p): p is DeliveryProvider => p !== null)
}

export interface PartnerPickupState {
  provider: ProviderKey
  label: string
  waitingCount: number
  lastRequestedAt: Date | null
  /** The partner collects without a request. */
  automatic: boolean
  /** Whether "Request" contacts the partner (false for Pathao). */
  sendsRequest: boolean
  /** Pick & Drop only: the business address a rider is sent to. */
  address?: string | null
}

/** What the button shows: one row per active partner. */
export async function pickupState(shopId: string | null): Promise<PartnerPickupState[]> {
  const partners = await activePartners(shopId)
  return Promise.all(partners.map(async p => {
    const [ids, extra, addresses] = await Promise.all([
      waitingParcels(p.key, shopId),
      PICKUP_MODE[p.key].sendsRequest ? readExtra(p.key, shopId) : null,
      p.key === 'PICKNDROP' ? getBusinessAddresses(shopId) : null,
    ])
    return {
      provider: p.key,
      label: p.label,
      waitingCount: ids.length,
      lastRequestedAt: lastPickupRequestAt(extra),
      ...PICKUP_MODE[p.key],
      ...(p.key === 'PICKNDROP' ? { address: addresses?.addresses?.[0] ?? null } : {}),
    }
  }))
}

async function requestOne(p: DeliveryProvider, shopId: string | null, force: boolean, actor: string): Promise<PartnerPickupResult> {
  const mode = PICKUP_MODE[p.key]
  const ids = await waitingParcels(p.key, shopId)
  const extra = mode.sendsRequest ? await readExtra(p.key, shopId) : null
  const base = { provider: p.key, label: p.label, waitingCount: ids.length, automatic: mode.automatic }
  const decision = pickupDecision({ waitingCount: ids.length, lastRequestedAt: lastPickupRequestAt(extra), now: new Date(), force })
  if (!decision.allow) {
    return { ...base, ok: false, message: REFUSALS[decision.reason!](p.label), skipped: decision.reason }
  }

  let sent: { ok: boolean; message: string; automatic?: boolean }
  try {
    sent = await p.requestPickup!({ shopId, trackingIds: ids })
  } catch (err) {
    return { ...base, ok: false, message: err instanceof Error ? err.message : `${p.label} pickup failed` }
  }
  const result = { ...base, ok: sent.ok, message: sent.message, automatic: sent.automatic ?? mode.automatic }
  if (!sent.ok || !mode.sendsRequest) return result

  // The partner has taken the request. A failure to record it must not read as a failed request.
  try {
    await writeExtra(p.key, shopId, withPickupRequest(extra, new Date(), actor))
  } catch (err) {
    console.error('[pickup] could not record the pickup request', { provider: p.key, shopId, err })
    return { ...result, message: `${sent.message} (Pickup requested, but it could not be recorded, so do not request it again right away.)` }
  }
  return result
}

/**
 * Without `provider`: every active partner of the account, in registry order (a partner with
 * nothing waiting comes back skipped 'nothing-waiting'). With one: that partner only.
 * pickupDecision applies per partner. Partner errors come back as ok:false, never thrown.
 */
export async function requestPickup(v: { provider?: ProviderKey; shopId: string | null; force?: boolean; actor: string }): Promise<{ results: PartnerPickupResult[] }> {
  const force = v.force === true
  if (v.provider) {
    const p = providers.find(x => x.key === v.provider)
    if (!p?.requestPickup) return { results: [] }
    if (!(await p.isActive({ shopId: v.shopId }))) {
      return { results: [{ provider: p.key, label: p.label, waitingCount: 0, ok: false, automatic: PICKUP_MODE[p.key].automatic, message: `${p.label} is not set up for this account.` }] }
    }
    return { results: [await requestOne(p, v.shopId, force, v.actor)] }
  }
  const partners = await activePartners(v.shopId)
  const results: PartnerPickupResult[] = []
  for (const p of partners) results.push(await requestOne(p, v.shopId, force, v.actor))
  return { results }
}
