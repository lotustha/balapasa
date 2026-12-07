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
  orderCode: string
  name: string
  phone: string
  address: string
  city: string
  lat: number | null
  lng: number | null
  codAmount: number
  deliveryNote: string | null
  deliveryDest: Destination | null
  attempt: number
  parcel: Parcel
}

export interface BookingChoice {
  optionId?: string
  dest?: Destination
  charge?: number
  notes?: string
}

export interface DeliveryProvider {
  key: ProviderKey
  label: string
  isActive(): Promise<boolean>
  quote(dest: Destination, parcel: Parcel): Promise<{ options: DeliveryOption[]; error?: string }>
  book(order: OrderForBooking, choice: BookingChoice): Promise<{ trackingId: string; trackingUrl: string | null; charge: number | null; raw: unknown }>
  cancel?(order: OrderForBooking): Promise<{ ok: boolean; manualStep?: string }>
  fetchStatus(trackingIds: string[]): Promise<Record<string, string | null>>
  mapStatus(raw: string): { stage: MappedStatus | null; label: string; failed?: boolean }
}
