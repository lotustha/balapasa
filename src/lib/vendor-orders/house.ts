// House only. A vendor order is an `orders` row with a shop; a house order has none. Every read
// of orders that means "the platform's sales" carries HOUSE_ORDER (Prisma) or houseOrderSql()
// (SQL), and every staff route that acts on or reads one order answers vendorOrderRefusal first.
// src/lib/vendor-orders/house-only-files.mjs lists the files, and house-only.test.mjs holds them
// to it. No imports, so the tests can load it.

/** Spread into a Prisma `where` on orders, or nest as `{ order: HOUSE_ORDER }` on a child table. */
export const HOUSE_ORDER = { shopId: null } as const

/** The same filter in SQL: `shop_id IS NULL`, qualified by the alias when one is given. */
export function houseOrderSql(alias = ''): string {
  return `${alias ? `${alias}.` : ''}shop_id IS NULL`
}

export const VENDOR_ORDER_STAFF = "This order belongs to a seller's shop. Open it under Vendors, Orders."

/** The payment doors' answer for a seller's order: it is never paid online. */
export const VENDOR_ORDER_COD_ONLY = 'This order is paid in cash on delivery.'

/** 409 with the one sentence for an order with a shop; null for a house order or no order. */
export function vendorOrderRefusal(order: { shopId: string | null } | null): Response | null {
  if (!order || order.shopId == null) return null
  return Response.json({ error: VENDOR_ORDER_STAFF }, { status: 409 })
}
