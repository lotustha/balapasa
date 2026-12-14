// Pure rules for booking and cancelling a delivery through the registry, and for the
// explicit "change the customer's delivery charge" action. No imports but types, so
// node --test can load this file.
//
// Spec section 8: the customer's delivery charge is fixed when the order is placed.
// Booking writes what the partner charges into carrierCharge and leaves deliveryCharge,
// total and codAmount alone.

import type { BookingResult, Destination, OrderForBooking, ProviderKey } from './types'

/** The order fields these rules read (a subset of the Prisma Order row). */
export interface BookingOrderRow {
  id: string
  orderCode: string | null
  name: string
  phone: string
  address: string
  city: string
  house: string | null
  road: string | null
  lat: number | null
  lng: number | null
  total: number
  subtotal: number
  advancePaid: number | null
  paymentMethod: string
  expressDelivery: boolean
  deliveryNote: string | null
  deliveryDest: unknown
  pndAttempts: number | null
  /** Earlier Hello Service bookings of this order. Optional so older callers still fit. */
  hsnAttempts?: number | null
  shippingProvider: string | null
  shippingOption: string | null
  carrierTrackingId: string | null
  pndOrderId: string | null
  pathaoOrderId: string | null
  pathaoHash: string | null
  /** The order's vendor shop (null on a house order). Optional so older callers still fit. */
  shopId?: string | null
}

/**
 * Cash the courier collects (same formula as assign-delivery): PARTIAL_COD already paid
 * `advancePaid` online, so only the remainder; plain COD the whole total; prepaid nothing.
 */
export function codToCollect(order: { paymentMethod: string; advancePaid: number | null }, total: number): number {
  const isPartial = order.paymentMethod === 'PARTIAL_COD'
  const isCod = order.paymentMethod === 'COD' || isPartial
  return !isCod ? 0 : Math.max(0, total - (isPartial ? (order.advancePaid ?? 0) : 0))
}

/**
 * assign-delivery's new body is `{ provider, optionId?, dest?, charge?, notes? }`. Any body
 * with `type` is the old format (the staff Flutter app and today's admin page) and keeps
 * today's behaviour.
 */
export function isNewFormatBody(body: unknown): body is { provider: string } {
  if (!body || typeof body !== 'object') return false
  const b = body as Record<string, unknown>
  return b.type === undefined && typeof b.provider === 'string'
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** A Destination from untrusted JSON (a request body or the order's deliveryDest column). */
export function asDestination(v: unknown): Destination | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const d: Destination = { text: typeof o.text === 'string' ? o.text : '', inValley: o.inValley === true }
  if (num(o.lat) !== undefined) d.lat = num(o.lat)
  if (num(o.lng) !== undefined) d.lng = num(o.lng)
  if (str(o.district)) d.district = str(o.district)
  if (str(o.municipality)) d.municipality = str(o.municipality)
  const pnd = o.pnd as Record<string, unknown> | undefined
  if (pnd && typeof pnd === 'object' && str(pnd.branch)) {
    d.pnd = { branch: str(pnd.branch)! }
    if (str(pnd.area)) d.pnd.area = str(pnd.area)
  }
  const hsn = o.hsn as Record<string, unknown> | undefined
  if (hsn && typeof hsn === 'object' && num(hsn.cityId) !== undefined && str(hsn.cityName)) {
    d.hsn = { cityId: num(hsn.cityId)!, cityName: str(hsn.cityName)! }
  }
  return d
}

/**
 * Fix 1: Pick & Drop books with the branch saved when the customer was quoted, then the
 * branch of the destination staff chose. Undefined means "guess from the address text"
 * (resolveBranchForAddress, then cityToDistrict), as for orders that have neither.
 */
export function pndBookingBranch(saved: Destination | null | undefined, chosen: Destination | null | undefined): string | undefined {
  return saved?.pnd?.branch || chosen?.pnd?.branch || undefined
}

/** Unique per dispatch attempt: attempt 0 is the bare id, attempt 1 is "<id>-1". */
export function pndVendorRef(orderId: string, attempt: number): string {
  return attempt > 0 ? `${orderId}-${attempt}` : orderId
}

/** Weight 1 kg when unknown; sides sent only when one is known, each unknown side as 1 cm. */
export function pndParcelFields(p: { weightKg: number; lengthCm: number; widthCm: number; heightCm: number }): {
  weightKg: number
  dimWeight: { lengthCm: number; widthCm: number; heightCm: number } | undefined
} {
  return {
    weightKg: p.weightKg > 0 ? p.weightKg : 1,
    dimWeight: (p.lengthCm || p.widthCm || p.heightCm)
      ? { lengthCm: p.lengthCm || 1, widthCm: p.widthCm || 1, heightCm: p.heightCm || 1 }
      : undefined,
  }
}

/** The Pathao service option to book: the one quoted as `pathao-<id>`, else the first. */
export function pickPathaoOption<T extends { id: number }>(options: T[], optionId: string | undefined): T {
  if (optionId) {
    const found = options.find(o => `pathao-${o.id}` === optionId)
    if (!found) throw new Error(`Pathao no longer offers the option "${optionId}": quote again`)
    return found
  }
  if (!options.length) throw new Error('Pathao answered no service option for this address')
  return options[0]
}

/** A partner's charge figure, or null when it is missing or not positive. */
export function positiveCharge(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Whether an order is booked with a partner, by the test the cancel routes have always used:
 * the shipping provider, or the option's name.
 */
export function bookedWith(key: ProviderKey, o: Pick<BookingOrderRow, 'shippingProvider' | 'shippingOption'>): boolean {
  const option = o.shippingOption?.toLowerCase() ?? ''
  if (o.shippingProvider === key) return true
  if (key === 'PATHAO') return option.includes('pathao')
  if (key === 'PICKNDROP') return option.includes('pick')
  return false
}

/**
 * The partner's id for the order's booking with `key`: carrierTrackingId when the order's
 * provider is that partner, else the old columns (Pick & Drop: pndOrderId or pathaoOrderId;
 * Pathao: the hash its cancel and parcel calls take).
 */
export function bookingTrackingId(
  key: ProviderKey,
  o: Pick<BookingOrderRow, 'shippingProvider' | 'carrierTrackingId' | 'pndOrderId' | 'pathaoOrderId' | 'pathaoHash'>,
): string | null {
  if (o.shippingProvider === key && o.carrierTrackingId) return o.carrierTrackingId
  if (key === 'PICKNDROP') return o.pndOrderId || o.pathaoOrderId || null
  if (key === 'PATHAO') return o.pathaoHash || null
  return null
}

/**
 * What a booking writes on the order: the tracking columns as the old route wrote them, plus
 * carrierTrackingId and carrierCharge. Never deliveryCharge, total, codAmount or deliveryDest.
 */
export interface BookingColumns {
  status:            'CONFIRMED'
  shippingProvider:  ProviderKey
  shippingOption:    string | null
  carrierTrackingId: string | null
  carrierCharge:     number | null
  trackingUrl:       string | null
  pathaoOrderId?:    string | null
  pndOrderId?:       string | null
  pathaoHash?:       string | null
  pndAttempts?:      number
  hsnAttempts?:      number
}

export function bookingColumns(key: ProviderKey, booked: BookingResult, order: Pick<BookingOrderRow, 'pndAttempts' | 'hsnAttempts'>): BookingColumns {
  const id = booked.trackingId || null
  const base: BookingColumns = {
    status:            'CONFIRMED',
    shippingProvider:  key,
    shippingOption:    booked.label ?? null,
    carrierTrackingId: id,
    carrierCharge:     booked.charge,
    trackingUrl:       booked.trackingUrl || null,
  }
  if (key === 'PICKNDROP') {
    return { ...base, pathaoOrderId: id, pndOrderId: id, pathaoHash: id, pndAttempts: (order.pndAttempts ?? 0) + 1 }
  }
  if (key === 'PATHAO') {
    // pndOrderId cleared: no column may point at an earlier (cancelled) Pick & Drop booking.
    return { ...base, pathaoOrderId: booked.displayId || null, pathaoHash: id, pndOrderId: null }
  }
  // Hello Service: counts bookings so a re-booking sends "<code>-2", not the code again.
  if (key === 'HELLOSERVICE') return { ...base, hsnAttempts: (order.hsnAttempts ?? 0) + 1 }
  return base
}

/**
 * The order as a partner adapter sees it. The cash to collect comes from the row's total: the
 * order's own total, or the planned total when it is handed withPlannedCharge(order, planned)
 * for a booking that changes the customer's charge.
 */
export function toOrderForBooking(
  o: BookingOrderRow,
  extra: { key: ProviderKey; description: string; quantity: number; pkg: { weightKg: number; lengthCm: number; widthCm: number; heightCm: number } },
): OrderForBooking {
  const cash = codToCollect(o, o.total)
  return {
    id:              o.id,
    orderCode:       o.orderCode ?? o.id,
    shopId:          o.shopId ?? null,
    name:            o.name,
    phone:           o.phone,
    address:         o.address,
    city:            o.city,
    house:           o.house,
    road:            o.road,
    lat:             o.lat,
    lng:             o.lng,
    codAmount:       cash,
    isCod:           o.paymentMethod === 'COD' || o.paymentMethod === 'PARTIAL_COD',
    declaredValue:   o.total,
    expressDelivery: o.expressDelivery,
    description:     extra.description,
    deliveryNote:    o.deliveryNote,
    deliveryDest:    asDestination(o.deliveryDest),
    attempt:         extra.key === 'PICKNDROP' ? (o.pndAttempts ?? 0) : extra.key === 'HELLOSERVICE' ? (o.hsnAttempts ?? 0) : 0,
    trackingId:      bookingTrackingId(extra.key, o),
    parcel: {
      weightKg:  extra.pkg.weightKg,
      lengthCm:  extra.pkg.lengthCm,
      widthCm:   extra.pkg.widthCm,
      heightCm:  extra.pkg.heightCm,
      quantity:  extra.quantity,
      codAmount: cash,
      subtotal:  o.subtotal,
    },
  }
}

/** The body of POST /api/admin/orders/[id]/delivery-charge. */
export function parseChargeChange(body: unknown): { deliveryCharge: number; reason: string } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Send { deliveryCharge, reason }' }
  const b = body as Record<string, unknown>
  const charge = b.deliveryCharge
  if (typeof charge !== 'number' || !Number.isFinite(charge) || charge < 0) {
    return { error: 'deliveryCharge must be a number of 0 or more' }
  }
  const reason = typeof b.reason === 'string' ? b.reason.trim() : ''
  if (!reason) return { error: 'A reason is required' }
  return { deliveryCharge: charge, reason }
}

/**
 * The customer's charge sent with a new-format booking (`customerCharge`, `reason`). Absent, null
 * or equal to the order's current charge: no change, so a free-delivery order stays free unless
 * staff send a positive charge. A different charge needs a reason, as the delivery-charge route does.
 */
export function parseCustomerCharge(body: unknown, current: number): { change: null } | { change: { deliveryCharge: number; reason: string } } | { error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const charge = b.customerCharge
  if (charge === undefined || charge === null) return { change: null }
  if (typeof charge !== 'number' || !Number.isFinite(charge) || charge < 0) {
    return { error: 'customerCharge must be a number of 0 or more' }
  }
  if (charge === current) return { change: null }
  const reason = typeof b.reason === 'string' ? b.reason.trim() : ''
  if (!reason) return { error: 'A reason is required' }
  return { change: { deliveryCharge: charge, reason } }
}

/** The customer's money fields after a charge change. */
export interface ChargeFields { deliveryCharge: number; total: number; codAmount: number | null }

/**
 * The money fields for a new customer charge, given the total the caller computed for it
 * (computeOrderTotal). codAmount is kept in step only for PARTIAL_COD, as the delivery-charge
 * route has always done; other orders keep theirs.
 */
export function chargeFields(
  order: { paymentMethod: string; advancePaid: number | null; codAmount: number | null },
  deliveryCharge: number,
  total: number,
): ChargeFields {
  return { deliveryCharge, total, codAmount: order.paymentMethod === 'PARTIAL_COD' ? codToCollect(order, total) : order.codAmount }
}

/**
 * The order handed to the partner: the stored row, or, when the booking carries a new
 * customer charge, the row with the planned money in memory, so the partner is sent the cash
 * of the new total. Nothing is written before the partner has booked.
 */
export function withPlannedCharge<T extends { deliveryCharge: number; total: number; codAmount: number | null }>(order: T, planned: ChargeFields | null): T {
  return planned ? { ...order, ...planned } : order
}

/**
 * What a successful new-format booking writes on the order: the planned money fields when the
 * customer's charge changes (none otherwise), the booking columns, the courier cash amount
 * cleared (a new parcel), and the staff note appended.
 */
export function bookingWrite(
  key: ProviderKey,
  booked: BookingResult,
  order: Pick<BookingOrderRow, 'pndAttempts' | 'hsnAttempts'> & { notes?: string | null },
  planned: ChargeFields | null,
  notes: string | undefined,
): Partial<ChargeFields> & BookingColumns & { carrierCod: null; carrierCodCheckedAt: null; notes: string | null } {
  return {
    ...(planned ?? {}),
    ...bookingColumns(key, booked, order),
    carrierCod:          null,   // a new parcel: the old parcel's cash amount is not its own
    carrierCodCheckedAt: null,
    notes: notes ? `${order.notes ?? ''}\n[Delivery] ${notes}`.trim() : (order.notes ?? null),
  }
}

/**
 * Old-format Pathao booking: the customer charge the order will be written with, when it is known
 * before the parcel is created. Free delivery (current charge 0 or less) is written as 0; otherwise
 * the request's number. Null when the request has no number: the route then writes Pathao's own
 * charge from its answer, which is not known before the call.
 */
export function pathaoKnownCharge(current: number | null, requested: unknown): number | null {
  if ((current ?? 0) <= 0) return 0
  return typeof requested === 'number' && Number.isFinite(requested) ? requested : null
}

// The status-log line for a charge change is a fixed sentence (CHARGE_CHANGED_COMMENT in
// status-log-text.ts): the amounts, the reason and who changed it stay in the row's payload.
