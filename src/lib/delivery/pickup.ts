// "Request pickup": tell Pick & Drop to send a rider for the parcels already booked with it and
// still waiting at a shop (the house when shopId is null). Never done on booking, only by this
// explicit action. The WhatsApp assistant reuses requestPickup.

import { prisma } from '@/lib/prisma'
import { invalidatePndCache } from '@/lib/logistics-config'
import { getBusinessAddresses, pndRequestPickup } from '@/lib/pickndrop'
import { lastPickupRequestAt, pickupDecision, withPickupRequest, type PickupRefusal } from './pickup-rules'

export interface PickupResult {
  ok: boolean
  message: string
  waitingCount: number
  /** Set when the request was refused before any call to Pick & Drop. */
  reason?: PickupRefusal
}

const REFUSALS: Record<PickupRefusal, string> = {
  'nothing-waiting': 'No Pick & Drop parcel is waiting for pickup.',
  'recently-requested': 'A pickup was requested less than 30 minutes ago.',
}

/** Orders of this shop booked with Pick & Drop and not yet handed over (CONFIRMED or PROCESSING). */
export function countWaitingPickups(shopId: string | null): Promise<number> {
  return prisma.order.count({
    where: {
      shopId,
      shippingProvider: 'PICKNDROP',
      OR: [{ carrierTrackingId: { not: null } }, { pndOrderId: { not: null } }],
      status: { in: ['CONFIRMED', 'PROCESSING'] },
    },
  })
}

async function readExtra(shopId: string | null): Promise<unknown> {
  if (shopId === null) return (await prisma.logisticsSettings.findUnique({ where: { provider: 'PICKNDROP' } }))?.extra ?? null
  return (await prisma.shopCourierAccount.findUnique({ where: { shopId_provider: { shopId, provider: 'PICKNDROP' } } }))?.extra ?? null
}

async function writeExtra(shopId: string | null, extra: Record<string, unknown>): Promise<void> {
  const json = extra as object
  if (shopId === null) {
    await prisma.logisticsSettings.upsert({ where: { provider: 'PICKNDROP' }, create: { provider: 'PICKNDROP', extra: json }, update: { extra: json } })
  } else {
    await prisma.shopCourierAccount.update({ where: { shopId_provider: { shopId, provider: 'PICKNDROP' } }, data: { extra: json } })
  }
  invalidatePndCache()
}

/** What the button shows: parcels waiting and when a pickup was last requested. */
export async function pickupState(shopId: string | null): Promise<{ waitingCount: number; lastRequestedAt: Date | null; address: string | null }> {
  const [waitingCount, extra, addresses] = await Promise.all([countWaitingPickups(shopId), readExtra(shopId), getBusinessAddresses(shopId)])
  return { waitingCount, lastRequestedAt: lastPickupRequestAt(extra), address: addresses?.addresses?.[0] ?? null }
}

export async function requestPickup(v: { shopId: string | null; force?: boolean; actor: string }): Promise<PickupResult> {
  const waitingCount = await countWaitingPickups(v.shopId)
  const extra = await readExtra(v.shopId)
  const decision = pickupDecision({ waitingCount, lastRequestedAt: lastPickupRequestAt(extra), now: new Date(), force: v.force === true })
  if (!decision.allow) {
    return { ok: false, message: REFUSALS[decision.reason!], waitingCount, reason: decision.reason }
  }

  const addresses = await getBusinessAddresses(v.shopId)
  const vendorAddress = addresses?.addresses?.[0]
  if (!vendorAddress) {
    return { ok: false, message: 'Pick & Drop gave no pickup address for this account. Check its keys in Settings.', waitingCount }
  }

  let sent: Awaited<ReturnType<typeof pndRequestPickup>>
  try {
    sent = await pndRequestPickup(vendorAddress, v.shopId)
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Pick & Drop pickup failed', waitingCount }
  }
  if (!sent.ok) return { ok: false, message: sent.message, waitingCount }

  // The partner has accepted the pickup. A failure to record it must not read as a failed request.
  try {
    await writeExtra(v.shopId, withPickupRequest(extra, new Date(), v.actor))
  } catch {
    return { ok: true, message: `${sent.message} (Pickup requested, but it could not be recorded, so do not request it again right away.)`, waitingCount }
  }
  return { ok: true, message: sent.message, waitingCount }
}
