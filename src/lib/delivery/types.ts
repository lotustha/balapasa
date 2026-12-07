// Shared shapes for the delivery-partner layer. Types only (erased at runtime).

import type { MappedStatus } from './status'

export type ProviderKey = 'PATHAO' | 'PICKNDROP' | 'HELLOSERVICE'

/** Output of the address resolver. */
export interface Destination {
  text: string
  lat?: number
  lng?: number
  district?: string
  municipality?: string
  inValley: boolean
  pnd?: { branch: string; area?: string }
  hsn?: { cityId: number; cityName: string }
  /**
   * The old dropdown form's other fragments, sent by /api/shipping/coverage so
   * Pick & Drop matches the branch and fills location/city_area exactly as before.
   * When absent, Pick & Drop matches on the pieces of `text`.
   */
  parts?: { province?: string; ward?: string; street?: string; tole?: string; landmark?: string }
  /**
   * Set by /api/shipping/estimate only: Pick & Drop finds the branch from the
   * city (district) alone, by the single-string lookup, as that route always
   * did. No address atoms are matched and no location/city_area is sent.
   */
  cityOnly?: boolean
}

export interface Parcel {
  weightKg: number
  lengthCm: number
  widthCm: number
  heightCm: number
  quantity: number
  codAmount: number
  subtotal: number
  /** The vendor shop the parcel ships from (null or absent = a house order); picks the courier account. */
  shopId?: string | null
}

export interface DeliveryOption {
  id: string
  provider: ProviderKey | 'STORE_PICKUP' | 'COURIER'
  providerLabel: string
  name: string
  charge: number
  eta: string | null
  /** True when not from a live answer or the rate table. */
  estimated: boolean
  meta?: Record<string, unknown>
}

export interface OrderForBooking {
  id: string
  /** The order code, or the id when the order has none. */
  orderCode: string
  /** The order's vendor shop, null for a house order: picks the courier account. */
  shopId: string | null
  name: string
  phone: string
  address: string
  city: string
  house: string | null
  road: string | null
  lat: number | null
  lng: number | null
  /** Cash the partner collects: the whole total for COD, the remainder for PARTIAL_COD, 0 when prepaid. */
  codAmount: number
  /** True for COD and PARTIAL_COD. */
  isCod: boolean
  /** The order total (the declared value of a prepaid parcel). */
  declaredValue: number
  expressDelivery: boolean
  /** One line of what is in the parcel, e.g. "2× Mug, 1× Tray". */
  description: string
  deliveryNote: string | null
  deliveryDest: Destination | null
  /** Earlier booking attempts with this partner (Pick & Drop's vendor reference suffix). */
  attempt: number
  /** The partner's id for the order's current booking, if any (used by cancel). */
  trackingId: string | null
  /** For booking, a side or weight of 0 means unknown (no product has it). */
  parcel: Parcel
}

export interface BookingChoice {
  optionId?: string
  dest?: Destination
  /** What the partner quoted, used when its booking answer names no charge. */
  charge?: number
  notes?: string
}

export interface BookingResult {
  trackingId: string
  trackingUrl: string | null
  /** What the partner charges the shop, or null when unknown. Never the customer's charge. */
  charge: number | null
  raw: unknown
  /** The id shown to people when it differs from trackingId (Pathao's order_id). */
  displayId?: string
  /** What the order's shippingOption shows, e.g. "Pick & Drop — <branch>". */
  label?: string
}

/** The same four limits as CarrierLimits in logistics-config. */
export interface ParcelLimits {
  maxWeightKg: number
  maxLengthCm: number
  maxWidthCm: number
  maxHeightCm: number
}

export interface DeliveryProvider {
  key: ProviderKey
  label: string
  /** Whether the partner is on for `ctx.shopId`'s account (null or absent = the house account). */
  isActive(ctx?: { shopId: string | null }): Promise<boolean>
  /** The parcel limits for this partner, when it has any. */
  limits?(): Promise<ParcelLimits>
  quote(dest: Destination, parcel: Parcel): Promise<{ options: DeliveryOption[]; error?: string }>
  book(order: OrderForBooking, choice: BookingChoice): Promise<BookingResult>
  cancel?(order: Pick<OrderForBooking, 'id' | 'orderCode' | 'trackingId'> & { shopId?: string | null }): Promise<{ ok: boolean; manualStep?: string }>
  /** `ctx.shopId` picks the courier account (null or absent = the house account). */
  fetchStatus(trackingIds: string[], ctx?: { shopId: string | null }): Promise<Record<string, string | null>>
  mapStatus(raw: string): { stage: MappedStatus | null; label: string; failed?: boolean }
  /**
   * "Request pickup" for the parcels waiting at `ctx.shopId`'s account (null = the house).
   * `automatic`: the partner collects without a request. Never throws for a partner's refusal.
   */
  requestPickup?(ctx: { shopId: string | null; trackingIds: string[] }): Promise<{ ok: boolean; message: string; automatic?: boolean }>
}
