// Pick & Drop behind the DeliveryProvider interface. Quotes go through
// calculatePndRates (live rate, or the fallback table marked estimated).
// Booking, cancel and status call createPndOrder / cancelPndOrder /
// getPndOrderDetails as the old routes do.
//
// Every call resolves the account from the shop: a house order (no shop) uses the house
// account exactly as before; a vendor shop its own active account, and a vendor shop without
// one gets no option and no booking (never the house account).

import { getPicknDropConfig } from '@/lib/logistics-config'
import {
  calculatePndRates, addressAtoms, createPndOrder, cancelPndOrder, getPndOrderDetails,
  resolveBranchForAddress, cityToDistrict, getBusinessAddresses,
} from '@/lib/pickndrop'
import { postPickupNotification } from '../pnd-pickup-client'
import { pndPickup } from '../pickup-partners'
import { PND_STATUS_MAP } from '@/lib/pickndrop-webhook'
import { etaFromSeconds } from '../legacy-shapes'
import { pndQuoteInputs } from './pnd-inputs'
import { pndBookingBranch, pndParcelFields, pndVendorRef, positiveCharge } from '../booking-rules'
import { mapFromTable } from '../status-table'
import type {
  BookingChoice, BookingResult, DeliveryOption, DeliveryProvider, Destination, OrderForBooking, Parcel,
} from '../types'

const LABEL = 'Pick & Drop'
const PND_NO_SHOP_ACCOUNT = 'This shop has no Pick & Drop account'

/** False only for a vendor shop with no active account of its own; house orders are unchanged. */
async function shopHasAccount(shopId: string | null): Promise<boolean> {
  return shopId === null || (await getPicknDropConfig(shopId)).isActive
}

async function quote(dest: Destination, parcel: Parcel): Promise<{ options: DeliveryOption[]; error?: string }> {
  const shopId = parcel.shopId ?? null
  // calculatePndRates prices even a failure (the fallback table), so check the account first.
  if (!(await shopHasAccount(shopId))) return { options: [] }
  const { toCity, ...where } = pndQuoteInputs(dest, addressAtoms)

  const { options, error } = await calculatePndRates('Kathmandu', toCity, {
    ...where,
    weightKg: parcel.weightKg,
    lengthCm: parcel.lengthCm,
    widthCm:  parcel.widthCm,
    heightCm: parcel.heightCm,
  }, shopId)

  return {
    options: options.map(rate => ({
      id:            rate.id,
      provider:      'PICKNDROP',
      providerLabel: LABEL,
      name:          rate.name,
      charge:        rate.charge_after_discount,
      eta:           etaFromSeconds(rate.dropoff_eta),
      estimated:     rate.estimated,
      meta: {
        zone:       rate.zone,
        type:       rate.type,
        // Which branch the address resolved to and the base/surge breakdown,
        // so the quoted rate is auditable.
        branch:     rate.meta.destinationBranch,
        basePrice:  rate.meta.basePrice,
        surgePrice: rate.meta.surgePrice,
        dropoffEta: rate.dropoff_eta,
        chargeBeforeDiscount: rate.charge,
        discount:   rate.discount,
        distance:   rate.distance,
      },
    })),
    error,
  }
}

async function book(order: OrderForBooking, choice: BookingChoice): Promise<BookingResult> {
  if (!(await shopHasAccount(order.shopId))) throw new Error(PND_NO_SHOP_ACCOUNT)
  // Fix 1: the branch saved at checkout, then the one staff chose, and only then a
  // guess from the address text (and the municipality-to-district map last, as before).
  const branch = pndBookingBranch(order.deliveryDest, choice.dest)
    ?? (await resolveBranchForAddress(addressAtoms(order.address, order.city), undefined, order.shopId)).branch?.branch_name
    ?? cityToDistrict(order.city)

  const { weightKg, dimWeight } = pndParcelFields(order.parcel)
  const result = await createPndOrder({
    customerName:         order.name,
    primaryMobileNo:      order.phone.replace(/\D/g, '').slice(-10),
    destinationBranch:    branch,
    destinationCityArea:  order.city,
    landmark:             [order.house, order.road, order.address].filter(Boolean).join(', ').slice(0, 200),
    codAmount:            order.codAmount,
    orderDescription:     order.description || `Order ${order.id}`,
    weightKg,
    dimWeight,
    // The customer's own delivery note; staff notes stay on the order.
    instruction:          order.deliveryNote ?? undefined,
    customerLatitude:     order.lat ?? undefined,
    customerLongitude:    order.lng ?? undefined,
    vendorTrackingNumber: pndVendorRef(order.id, order.attempt),
    expressDelivery:      order.expressDelivery,
  }, order.shopId)

  return {
    trackingId:  result.trackingId,
    trackingUrl: result.trackingUrl || null,
    charge:      positiveCharge(result.charge) ?? positiveCharge(choice.charge),
    raw:         result.raw,
    label:       `${LABEL} — ${branch}`,
  }
}

async function cancel(order: Pick<OrderForBooking, 'trackingId'> & { shopId?: string | null }): Promise<{ ok: boolean }> {
  if (!order.trackingId) return { ok: false }
  const shopId = order.shopId ?? null
  if (!(await shopHasAccount(shopId))) throw new Error(PND_NO_SHOP_ACCOUNT)
  const r = await cancelPndOrder(order.trackingId, shopId)   // throws on a real failure
  return { ok: r.ok }
}

async function fetchStatus(trackingIds: string[], ctx?: { shopId: string | null }): Promise<Record<string, string | null>> {
  const shopId = ctx?.shopId ?? null
  const out: Record<string, string | null> = {}
  if (!(await shopHasAccount(shopId))) {
    for (const id of trackingIds) out[id] = null
    return out
  }
  for (const id of trackingIds) {
    const d = await getPndOrderDetails(id, shopId)   // null on any failure
    const raw = d?.status ?? d?.current_status
    out[id] = typeof raw === 'string' && raw ? raw : null
  }
  return out
}

// "Request pickup": one pickup notification for the account's first business address. Never on
// booking. A refusal or error comes back as ok:false with the message.
async function requestPickup(ctx: { shopId: string | null }): Promise<{ ok: boolean; message: string; automatic: boolean }> {
  const cfg = await getPicknDropConfig(ctx.shopId)
  if (!cfg.isActive) return { ok: false, automatic: false, message: 'Pick & Drop is not set up for this account.' }
  const vendorAddress = (await getBusinessAddresses(ctx.shopId))?.addresses?.[0] ?? null
  const out = await pndPickup(cfg, vendorAddress, postPickupNotification)
  if (out.ok) console.info('[pnd] pickup requested', { account: cfg.accountKey, vendorAddress })
  return out
}

async function limits() {
  const { maxWeightKg, maxLengthCm, maxWidthCm, maxHeightCm } = await getPicknDropConfig()
  return { maxWeightKg, maxLengthCm, maxWidthCm, maxHeightCm }
}

export const pickndropProvider: DeliveryProvider = {
  key: 'PICKNDROP',
  label: LABEL,
  // The shop's own account (a vendor shop never falls back to the house account).
  isActive: async ctx => (await getPicknDropConfig(ctx?.shopId ?? null)).isActive,
  limits,
  quote,
  book,
  cancel,
  fetchStatus,
  // The webhook's own table of exact status codes; anything else changes nothing.
  mapStatus: (raw: string) => mapFromTable(raw, PND_STATUS_MAP),
  requestPickup,
}
