// GET /api/orders/track answers without a login and returns the order row as it is (the apps
// read it). The columns the delivery-partner layer added are for the shop only and are taken
// off here: the buyer of a "Deliver to: Someone else" order, the resolved destination with its
// map pin, what the partner charges the shop, the cash the courier says it will collect (and
// when that was read), and the cron's bookkeeping. Pure: no imports.

export const SHOP_ONLY_ORDER_FIELDS = [
  'buyerName', 'buyerPhone', 'deliveryDest', 'carrierCharge', 'quotedCharge', 'carrierPolledAt', 'hsnAttempts',
  'carrierCod', 'carrierCodCheckedAt',
] as const

/** A copy of the order without the shop-only columns. Everything else is left as it was. */
export function withoutShopOnlyFields<T extends Record<string, unknown>>(order: T): Omit<T, typeof SHOP_ONLY_ORDER_FIELDS[number]> {
  const out: Record<string, unknown> = { ...order }
  for (const f of SHOP_ONLY_ORDER_FIELDS) delete out[f]
  return out as Omit<T, typeof SHOP_ONLY_ORDER_FIELDS[number]>
}

/**
 * The same columns as a Prisma `omit`, for a query whose rows go to the customer as they are
 * (GET /api/orders, the signed-in order list of the website and the apps). No customer screen
 * reads any of them.
 */
export const SHOP_ONLY_OMIT = Object.fromEntries(SHOP_ONLY_ORDER_FIELDS.map(f => [f, true])) as { [K in typeof SHOP_ONLY_ORDER_FIELDS[number]]: true }
