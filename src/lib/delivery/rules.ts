// The store's delivery rules: what a customer pays for a courier option once free delivery,
// the prorated share for mixed carts, the delivery subsidy and Express are applied.
//
// Moved out of CheckoutClient.tsx (the nonFreeSubtotal / proratedFactor / freeDelivery /
// rawDelivery / deliveryCharge block) so the server can compute the same figure the browser shows.
// rules.test.mjs pins it to the browser's results. Pure, no imports: unit tests load it directly.

/** Express same-day is a flat total. Keep equal to EXPRESS_FEE in src/lib/delivery-zone.ts
 *  (rules.test.mjs checks they match). */
export const EXPRESS_FEE = 150

/** Used when the FREE_DELIVERY_THRESHOLD setting is missing or unreadable, as the checkout
 *  (store-config `?? 5000`) and the order API floor both do. */
export const DEFAULT_FREE_THRESHOLD = 5000

export type FreeReason = 'FREE_MODE' | 'THRESHOLD' | 'ALL_ITEMS_FREE'

export interface DeliveryRulesInput {
  /** The courier option's quoted charge. */
  baseCharge: number
  /** Subtotal of the house package's lines. */
  subtotal: number
  /** app_settings DELIVERY_MODE; only 'FREE' makes delivery free store-wide. */
  deliveryMode: string
  /** FREE_DELIVERY_THRESHOLD; null = setting missing, read as DEFAULT_FREE_THRESHOLD. */
  freeThreshold: number | null
  /** The same lines as `subtotal`, with each product's free-delivery flag. */
  items: { lineTotal: number; freeDelivery: boolean }[]
  /** Credit from the active DELIVERY_SUBSIDY rule, 0 when none. */
  subsidy: number
  /** The customer picked the Express option. */
  express: boolean
  /** Express is possible for this destination and time (expressEligibility in delivery-zone.ts). */
  expressEligible: boolean
}

export interface DeliveryRulesResult {
  finalCharge: number
  /** True when a free-delivery rule applied (not when the subsidy merely covered the charge). */
  free: boolean
  /** Which free-delivery rule applied, null when none. */
  reason: FreeReason | null
}

export function applyDeliveryRules(i: DeliveryRulesInput): DeliveryRulesResult {
  const subtotal = i.subtotal
  const threshold = i.freeThreshold ?? DEFAULT_FREE_THRESHOLD
  const nonFreeSubtotal = i.items.reduce((s, line) => (line.freeDelivery ? s : s + line.lineTotal), 0)
  const allItemsFree = subtotal > 0 && nonFreeSubtotal === 0
  const proratedFactor = subtotal > 0 ? nonFreeSubtotal / subtotal : 1

  const freeMode = i.deliveryMode === 'FREE'
  // In FREE mode no courier option is picked and /api/orders refuses Express, so it never applies.
  const isExpress = i.express && i.expressEligible && !freeMode

  const reason: FreeReason | null = isExpress ? null
    : freeMode ? 'FREE_MODE'
    : subtotal >= threshold ? 'THRESHOLD'
    : allItemsFree ? 'ALL_ITEMS_FREE'
    : null
  const free = reason !== null

  // Express is a paid upgrade: it ignores free-delivery promos and proration.
  const rawDelivery = isExpress ? EXPRESS_FEE
    : free ? 0
    : Math.round(i.baseCharge * proratedFactor)
  // The browser takes the subsidy off every charge, Express included. A negative credit is ignored.
  const finalCharge = Math.max(0, rawDelivery - Math.max(0, i.subsidy))
  return { finalCharge, free, reason }
}
