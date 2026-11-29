import 'server-only'
import { prisma } from '@/lib/prisma'
import { BUYER_DAILY_CAP, isOverLimit, nepalDay, orderIsReal } from '@/lib/catalog/shop-state'

// The per-day counter behind a shop's daily order limit. It is kept by order, so it can
// be neither drained nor padded: one row per shop and order, written once, and one buyer
// counts at most BUYER_DAILY_CAP times per shop per day.

/**
 * Records that this order counts for this shop on the Nepal day of `at`. Recording the
 * same order again changes nothing and returns the same count. `counted` says whether the
 * order's row counts (a third order of one buyer that day is recorded but does not);
 * `reached` is the plain fact "the shop has a limit and the day's count is at it".
 */
export async function recordShopOrder(
  shopId: string,
  orderId: string,
  opts: { buyerKey: string | null; at?: Date },
): Promise<{ orders: number; limit: number | null; reached: boolean; counted: boolean }> {
  const day = nepalDay(opts.at ?? new Date())
  const buyerKey = opts.buyerKey
  await prisma.$executeRaw`
    INSERT INTO shop_day_orders (shop_id, order_id, day, buyer_key, counted)
    VALUES (${shopId}, ${orderId}, ${day}, ${buyerKey},
            (${buyerKey}::text IS NULL OR (
              SELECT COUNT(*) FROM shop_day_orders
               WHERE shop_id = ${shopId} AND day = ${day} AND buyer_key = ${buyerKey} AND counted
            ) < ${BUYER_DAILY_CAP}))
    ON CONFLICT (shop_id, order_id) DO NOTHING
  `
  const rows = await prisma.$queryRaw<{ orders: number; counted: boolean | null; daily_order_limit: number | null }[]>`
    SELECT (SELECT COUNT(*)::int FROM shop_day_orders WHERE shop_id = ${shopId} AND day = ${day} AND counted) AS orders,
           (SELECT counted FROM shop_day_orders WHERE shop_id = ${shopId} AND order_id = ${orderId}) AS counted,
           s.daily_order_limit
      FROM shops s
     WHERE s.id = ${shopId}
  `
  const orders = Number(rows[0]?.orders) || 0
  const limit = rows[0]?.daily_order_limit ?? null
  return { orders, limit, reached: isOverLimit(limit, orders), counted: rows[0]?.counted === true }
}

/**
 * Takes an order out of the shop's count. True when a row of today's Nepal day was
 * removed; a row of an earlier day is left alone, because yesterday is not rewritten.
 */
export async function releaseShopOrder(shopId: string, orderId: string, at: Date = new Date()): Promise<boolean> {
  const removed = await prisma.$executeRaw`
    DELETE FROM shop_day_orders
     WHERE shop_id = ${shopId} AND order_id = ${orderId} AND day = ${nepalDay(at)}
  `
  return removed > 0
}

/**
 * Brings the day counts in line with a website order's current state: a real order (paid,
 * or confirmed or later) is recorded for each shop it holds something of; one that is not
 * real any more (cancelled, or put back to pending and unpaid) is released. A product
 * with no shop counts for the house shop; without a house shop nothing is counted.
 *
 * Best effort by contract: a failure is logged and never reaches the caller.
 */
export async function settleOrderCount(orderId: string, at: Date = new Date()): Promise<void> {
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { status: true, paymentStatus: true, userId: true, phone: true, items: { select: { productId: true } } },
    })
    if (!order) return

    const house = await prisma.shop.findFirst({
      where: { slug: 'trendwave', vendor: { isPlatform: true } },
      select: { id: true },
    })
    if (!house) return

    const productIds = [...new Set(order.items.map(i => i.productId))]
    if (productIds.length === 0) return
    const products = await prisma.product.findMany({ where: { id: { in: productIds } }, select: { shopId: true } })
    const shopIds = [...new Set(products.map(p => p.shopId ?? house.id))]

    if (orderIsReal(order)) {
      const digits = (order.phone ?? '').replace(/\D/g, '')
      const buyerKey = order.userId ? order.userId : digits ? `phone:${digits}` : null
      for (const shopId of shopIds) await recordShopOrder(shopId, orderId, { buyerKey, at })
    } else {
      for (const shopId of shopIds) await releaseShopOrder(shopId, orderId, at)
    }
  } catch (e) {
    console.error('[shop-day] settleOrderCount failed', orderId, e)
  }
}

/** Counting rows per shop for today's Nepal day, in one grouped query. Every asked shop gets a number. */
export async function ordersToday(shopIds: string[], at: Date = new Date()): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const id of shopIds) counts[id] = 0
  if (shopIds.length === 0) return counts
  const rows = await prisma.$queryRaw<{ shop_id: string; orders: number }[]>`
    SELECT shop_id, COUNT(*)::int AS orders
      FROM shop_day_orders
     WHERE day = ${nepalDay(at)} AND counted AND shop_id = ANY(${shopIds}::text[])
     GROUP BY shop_id
  `
  for (const r of rows) counts[r.shop_id] = Number(r.orders) || 0
  return counts
}
