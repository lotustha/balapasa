// Pathao behind the DeliveryProvider interface. Quotes go through the
// on-demand estimation call. Booking, cancel and status call createParcel /
// cancelParcel / getParcel as the old routes do.
//
// The estimation request has no weight or size fields (and adding unknown
// fields to a live partner call is a risk), so of the Parcel only the value
// and whether cash is collected are sent: total_value and is_cod_active.

import { getPathaoConfig } from '@/lib/logistics-config'
import { estimateDelivery, createParcel, cancelParcel, getParcel } from '@/lib/pathao'
import { etaFromSeconds } from '../legacy-shapes'
import { pickPathaoOption, positiveCharge } from '../booking-rules'
import { pathaoPickup } from '../pickup-partners'
import type {
  BookingChoice, BookingResult, DeliveryOption, DeliveryProvider, Destination, OrderForBooking, Parcel,
} from '../types'

const LABEL = 'Pathao'

// Kathmandu receiver coordinates, used when the address has none.
const DEFAULT_RX_LAT = 27.7172
const DEFAULT_RX_LNG = 85.3240

interface PathaoServiceOption {
  id: number; name: string; distance: number
  charge: number; charge_after_discount: number; discount: number
  dropoff_eta: number; pickup_eta: number
}

async function quote(dest: Destination, parcel: Parcel): Promise<{ options: DeliveryOption[]; error?: string }> {
  const res = await estimateDelivery({
    receiverLat:     dest.lat ?? DEFAULT_RX_LAT,
    receiverLng:     dest.lng ?? DEFAULT_RX_LNG,
    receiverAddress: dest.text,
    totalValue:      parcel.subtotal,
    isCodActive:     parcel.codAmount > 0,
  })

  const serviceOptions: PathaoServiceOption[] = res?.data?.service_options ?? []
  const sid = res?.data?.sid ?? null

  const options: DeliveryOption[] = serviceOptions.map(opt => ({
    id:            `pathao-${opt.id}`,
    provider:      'PATHAO',
    providerLabel: LABEL,
    name:          opt.name,
    charge:        opt.charge,
    eta:           etaFromSeconds(opt.dropoff_eta),
    estimated:     false,
    meta: {
      sid,
      serviceOptionId:     opt.id,
      distance:            opt.distance,
      discount:            opt.discount,
      chargeAfterDiscount: opt.charge_after_discount,
      pickupEta:           opt.pickup_eta,
      dropoffEta:          opt.dropoff_eta,
    },
  }))

  const error = options.length === 0 && res?.status === false ? JSON.stringify(res).slice(0, 120) : undefined
  return { options, error }
}

// A parcel needs the estimate's session id (sid), which a quote shown earlier does not
// carry to the booking, so booking asks for a fresh estimate and books the option quoted
// as `choice.optionId` (or the first). Coordinates: the saved or chosen destination's,
// else the Kathmandu default the old route always sent.
async function book(order: OrderForBooking, choice: BookingChoice): Promise<BookingResult> {
  const dest = order.deliveryDest ?? choice.dest
  const receiverLat = dest?.lat ?? DEFAULT_RX_LAT
  const receiverLng = dest?.lng ?? DEFAULT_RX_LNG
  const receiverAddress = `${order.address}, ${order.city}`

  const estimate = await estimateDelivery({
    receiverLat, receiverLng, receiverAddress,
    totalValue:  order.declaredValue,
    isCodActive: order.isCod,
  })
  const sid = estimate?.data?.sid
  const option = pickPathaoOption<PathaoServiceOption>(estimate?.data?.service_options ?? [], choice.optionId)
  if (!sid) throw new Error('Pathao answered no session id (sid) for this address')

  const parcel = await createParcel({
    sid, serviceOptionId: option.id,
    receiverName:    order.name,
    receiverPhone:   order.phone,
    receiverAddress,
    receiverHouse:   order.house ?? undefined,
    receiverRoad:    order.road  ?? undefined,
    receiverLat, receiverLng,
    // For COD/partial, total_value is what Pathao collects (the remainder for
    // partial). Prepaid: the declared value.
    totalValue:      order.isCod ? order.codAmount : order.declaredValue,
    externalRefId:   order.id,
    isCod:           order.isCod,
  })

  // data.order_id (display), data.hashed_id (cancel and parcel ref), data.tracking_url
  const d = (parcel.data ?? {}) as Record<string, unknown>
  return {
    trackingId:  String(d.hashed_id ?? ''),
    displayId:   String(d.order_id ?? ''),
    trackingUrl: typeof d.tracking_url === 'string' ? d.tracking_url : null,
    charge:      positiveCharge(d.charge) ?? positiveCharge(option.charge) ?? positiveCharge(choice.charge),
    raw:         parcel,
    label:       LABEL,
  }
}

async function cancel(order: Pick<OrderForBooking, 'trackingId'>): Promise<{ ok: boolean }> {
  if (!order.trackingId) return { ok: false }
  await cancelParcel(order.trackingId)   // throws on a real failure
  return { ok: true }
}

async function fetchStatus(trackingIds: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {}
  for (const id of trackingIds) {
    try {
      // A mock parcel has no live status.
      if (id.startsWith('mock-')) { out[id] = null; continue }
      const res = await getParcel(id) as { data?: Record<string, unknown> } | null
      const raw = res?.data?.parcel_status ?? res?.data?.status
      out[id] = typeof raw === 'string' && raw ? raw : null
    } catch {
      out[id] = null
    }
  }
  return out
}

async function limits() {
  const { maxWeightKg, maxLengthCm, maxWidthCm, maxHeightCm } = await getPathaoConfig()
  return { maxWeightKg, maxLengthCm, maxWidthCm, maxHeightCm }
}

export const pathaoProvider: DeliveryProvider = {
  key: 'PATHAO',
  label: LABEL,
  // Pathao has only the house account, so the shop is not asked about.
  isActive: async () => (await getPathaoConfig()).isActive,
  limits,
  quote,
  book,
  cancel,
  fetchStatus,
  // Pathao is not polled (spec 3.6) and its parcel statuses are mapped for the
  // tracking page in src/lib/tracking.ts; here a raw status maps to no stage.
  mapStatus: (raw: string) => ({ stage: null, label: raw.trim().replace(/_/g, ' ') }),
  // A rider is dispatched when the order is booked: no call is made.
  requestPickup: async () => pathaoPickup(),
}
