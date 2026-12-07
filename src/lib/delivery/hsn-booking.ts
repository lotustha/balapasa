// The Hello Service create-parcel body, and the reasons a booking is refused before any call.
// Types only, so node --test can load it: the phone normaliser (phone.ts) is passed in, as an
// extensionless value import cannot be loaded by node and a `.ts` one is refused by tsc.

import type { BookingChoice, OrderForBooking } from './types'
import type { HelloServiceConfig } from './hsn-account'

export const HSN_NO_SHOP_MESSAGE = 'Hello Service has not enabled a shop for the API; contact Hello Service Support'

/** The order code for a first booking, then `-2`, `-3`: `attempt` counts earlier bookings. */
export function hsnExternalOrderId(orderCode: string, attempt: number): string {
  const n = Math.max(0, Math.floor(attempt || 0)) + 1
  return n >= 2 ? `${orderCode}-${n}` : orderCode
}

export interface HsnParcelBody {
  city_id: number
  customer_name: string
  service_type: 1 | 2 | 3
  customer_address: string
  customer_phone: string
  parcel_type_id: number
  shop_id: number
  cash_collection: number
  quantity: number
  weight: number
  external_order_id: string
  note?: string
  lat?: string
  long?: string
}

/**
 * The body for POST /parcel/store, or a thrown Error naming what is missing. The city is the
 * one staff chose for this booking, else the one saved at checkout. Pass phone.ts's
 * normaliseNepalMobile as the last argument.
 */
export function hsnParcelBody(
  order: OrderForBooking,
  cfg: Pick<HelloServiceConfig, 'isActive' | 'shopId' | 'parcelTypeId' | 'serviceType'>,
  choice: BookingChoice,
  normaliseNepalMobile: (input: string) => string | null,
): { body: HsnParcelBody; city: { cityId: number; cityName: string } } {
  if (!cfg.isActive) throw new Error('Hello Service is not set up for this shop')
  if (cfg.shopId === null) throw new Error(HSN_NO_SHOP_MESSAGE)
  if (cfg.parcelTypeId === null) throw new Error('Choose a default parcel type in the Hello Service settings first')
  const phone = normaliseNepalMobile(order.phone)
  if (!phone) {
    throw new Error(`Hello Service needs a 10-digit mobile number starting 98 or 97; this order has "${order.phone}"`)
  }
  const city = choice.dest?.hsn ?? order.deliveryDest?.hsn
  if (!city) throw new Error('This order has no Hello Service city; choose one before booking')

  const address = [order.house, order.road, order.address].map(s => s?.trim()).filter(Boolean).join(', ')
  const body: HsnParcelBody = {
    city_id:           city.cityId,
    customer_name:     order.name.slice(0, 191),
    service_type:      cfg.serviceType,
    customer_address:  address.slice(0, 191),
    customer_phone:    phone,
    parcel_type_id:    cfg.parcelTypeId,
    shop_id:           cfg.shopId,
    cash_collection:   order.codAmount,
    quantity:          Math.max(1, Math.floor(order.parcel.quantity || 0)),
    weight:            Math.max(1, Math.ceil(order.parcel.weightKg || 0)),
    external_order_id: hsnExternalOrderId(order.orderCode, order.attempt),
  }
  const note = order.deliveryNote?.trim()
  if (note) body.note = note.slice(0, 500)
  if (order.lat !== null && order.lng !== null) {
    body.lat = String(order.lat)
    body.long = String(order.lng)
  }
  return { body, city: { cityId: city.cityId, cityName: city.cityName } }
}
