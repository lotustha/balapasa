// Pick & Drop behind the DeliveryProvider interface. Quotes go through
// calculatePndRates (live rate, or the fallback table marked estimated).
// Booking, cancel and status call createPndOrder / cancelPndOrder /
// getPndOrderDetails as the old routes do.

import { getPicknDropConfig } from '@/lib/logistics-config'
import {
  calculatePndRates, addressAtoms, createPndOrder, cancelPndOrder, getPndOrderDetails,
  resolveBranchForAddress, cityToDistrict,
} from '@/lib/pickndrop'
import { PND_STATUS_MAP } from '@/lib/pickndrop-webhook'
import { etaFromSeconds } from '../legacy-shapes'
import { pndQuoteInputs } from './pnd-inputs'
import { pndBookingBranch, pndParcelFields, pndVendorRef, positiveCharge } from '../booking-rules'
import { mapFromTable } from '../status-table'
import type {
  BookingChoice, BookingResult, DeliveryOption, DeliveryProvider, Destination, OrderForBooking, Parcel,
} from '../types'

const LABEL = 'Pick & Drop'

async function quote(dest: Destination, parcel: Parcel): Promise<{ options: DeliveryOption[]; error?: string }> {
  const { toCity, ...where } = pndQuoteInputs(dest, addressAtoms)

  const { options, error } = await calculatePndRates('Kathmandu', toCity, {
    ...where,
    weightKg: parcel.weightKg,
    lengthCm: parcel.lengthCm,
    widthCm:  parcel.widthCm,
    heightCm: parcel.heightCm,
  })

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
  // Fix 1: the branch saved at checkout, then the one staff chose, and only then a
  // guess from the address text (and the municipality-to-district map last, as before).
  const branch = pndBookingBranch(order.deliveryDest, choice.dest)
    ?? (await resolveBranchForAddress(addressAtoms(order.address, order.city))).branch?.branch_name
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
  })

  return {
    trackingId:  result.trackingId,
    trackingUrl: result.trackingUrl || null,
    charge:      positiveCharge(result.charge) ?? positiveCharge(choice.charge),
    raw:         result.raw,
    label:       `${LABEL} — ${branch}`,
  }
}

async function cancel(order: Pick<OrderForBooking, 'trackingId'>): Promise<{ ok: boolean }> {
  if (!order.trackingId) return { ok: false }
  const r = await cancelPndOrder(order.trackingId)   // throws on a real failure
  return { ok: r.ok }
}

async function fetchStatus(trackingIds: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {}
  for (const id of trackingIds) {
    const d = await getPndOrderDetails(id)   // null on any failure
    const raw = d?.status ?? d?.current_status
    out[id] = typeof raw === 'string' && raw ? raw : null
  }
  return out
}

async function limits() {
  const { maxWeightKg, maxLengthCm, maxWidthCm, maxHeightCm } = await getPicknDropConfig()
  return { maxWeightKg, maxLengthCm, maxWidthCm, maxHeightCm }
}

export const pickndropProvider: DeliveryProvider = {
  key: 'PICKNDROP',
  label: LABEL,
  isActive: async () => (await getPicknDropConfig()).isActive,
  limits,
  quote,
  book,
  cancel,
  fetchStatus,
  // The webhook's own table of exact status codes; anything else changes nothing.
  mapStatus: (raw: string) => mapFromTable(raw, PND_STATUS_MAP),
}
