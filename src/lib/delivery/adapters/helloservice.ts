// Hello Service Nepal behind the DeliveryProvider interface. It has no price quote, no cancel
// and no webhook signature: the quote is our own rule (hsnCharge on the house base rates and
// the synced city's valley tag), cancel posts a comment and leaves a manual step.
//
// Every call resolves the account from the shop: a house order (no shop) uses the house row, a
// vendor shop its own account, and a vendor shop without one gets no option and no booking.

import { prisma } from '@/lib/prisma'
import { getHelloServiceConfig } from '@/lib/logistics-config'
import { hsnAddComment, hsnBulkStatus, hsnCreateParcel } from '@/lib/helloservice'
import { hsnCharge } from '../hsn-charge'
import { hsnParcelBody } from '../hsn-booking'
import { normaliseNepalMobile } from '../phone'
import { mapHsnStatus } from '../hsn-status'
import { positiveCharge } from '../booking-rules'
import { hsnPickupNote } from '../pickup-partners'
import type {
  BookingChoice, BookingResult, DeliveryOption, DeliveryProvider, Destination, OrderForBooking, Parcel,
} from '../types'

const LABEL = 'Hello Service'

async function quote(dest: Destination, parcel: Parcel): Promise<{ options: DeliveryOption[]; error?: string }> {
  if (!dest.hsn) return { options: [] }
  const cfg = await getHelloServiceConfig(parcel.shopId ?? null)
  if (!cfg.isActive) return { options: [] }

  const city = await prisma.hsnCity.findUnique({ where: { id: dest.hsn.cityId } })
  if (!city || !city.isActive) return { options: [], error: `city ${dest.hsn.cityId} is not in the synced city list` }

  const charge = hsnCharge(city.inValley ? cfg.valleyRate : cfg.outsideRate, parcel.weightKg)
  if (charge === null) return { options: [] }   // above 25 kg: not offered

  return {
    options: [{
      id:            'HELLOSERVICE:door',
      provider:      'HELLOSERVICE',
      providerLabel: LABEL,
      name:          LABEL,
      charge,
      eta:           cfg.etaText,
      estimated:     false,
      meta:          { cityId: city.id },
    }],
  }
}

async function book(order: OrderForBooking, choice: BookingChoice): Promise<BookingResult> {
  const cfg = await getHelloServiceConfig(order.shopId)
  // Throws before any call when the pickup shop, the phone, the city or the parcel type is missing.
  const { body, city } = hsnParcelBody(order, cfg, choice, normaliseNepalMobile)
  const parcel = await hsnCreateParcel(cfg, body)
  return {
    trackingId:  parcel.trackingId,
    trackingUrl: null,   // Hello Service publishes no public tracking link
    charge:      positiveCharge(parcel.deliveryCharge) ?? positiveCharge(choice.charge),
    raw:         parcel,
    label:       `${LABEL} — ${city.cityName}`,
  }
}

async function cancel(order: Pick<OrderForBooking, 'trackingId'> & { shopId?: string | null }): Promise<{ ok: boolean; manualStep?: string }> {
  if (!order.trackingId) return { ok: false }
  const cfg = await getHelloServiceConfig(order.shopId ?? null)
  if (!cfg.isActive) throw new Error('Hello Service is not set up for this shop')
  await hsnAddComment(cfg, order.trackingId, 'Merchant requests cancellation')
  return { ok: true, manualStep: 'Call Hello Service or cancel in their panel' }
}

async function fetchStatus(trackingIds: string[], ctx?: { shopId: string | null }): Promise<Record<string, string | null>> {
  const cfg = await getHelloServiceConfig(ctx?.shopId ?? null)
  if (!cfg.isActive) return Object.fromEntries(trackingIds.map(id => [id, null]))
  return hsnBulkStatus(cfg, trackingIds)
}

export const helloserviceProvider: DeliveryProvider = {
  key: 'HELLOSERVICE',
  label: LABEL,
  // The shop's own account (a vendor shop never falls back to the house account).
  isActive: async ctx => (await getHelloServiceConfig(ctx?.shopId ?? null)).isActive,
  quote,
  book,
  cancel,
  fetchStatus,
  // The spec's four groups (hsn-status.ts). A flagged status maps to no stage: staff decide.
  mapStatus: (raw: string) => {
    const { stage, label } = mapHsnStatus(raw)
    return { stage, label }
  },
  // No pickup call in their API: a booked parcel is already in their pickup queue. A
  // "Ready for pickup" note goes on each waiting parcel (at most 20).
  requestPickup: async ({ shopId, trackingIds }) => {
    const cfg = await getHelloServiceConfig(shopId)
    if (!cfg.isActive) return { ok: false, automatic: true, message: 'Hello Service is not set up for this account.' }
    return hsnPickupNote(cfg, trackingIds, hsnAddComment)
  },
}
