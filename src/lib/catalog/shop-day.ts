import 'server-only'
import { prisma } from '@/lib/prisma'
import {
  BUYER_DAILY_CAP, isOverLimit, nepalDay, orderIsReal, ordersToPromote, placedRecently, shopsToRelease,
} from '@/lib/catalog/shop-state'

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
 *
 * A counted row that goes frees one of its buyer's places: the buyer's oldest order of that
 * shop and day that was recorded without counting takes it, so three real orders with one
 * cancelled still count twice. (Two inserts of one buyer in the same instant can both count:
 * the limit is a brake, not a lock.)
 */
export async function releaseShopOrder(shopId: string, orderId: string, at: Date = new Date()): Promise<boolean> {
  const day = nepalDay(at)
  const removed = await prisma.$queryRaw<{ buyer_key: string | null; counted: boolean }[]>`
    DELETE FROM shop_day_orders
     WHERE shop_id = ${shopId} AND order_id = ${orderId} AND day = ${day}
    RETURNING buyer_key, counted
  `
  const gone = removed[0]
  if (gone?.counted && gone.buyer_key !== null) {
    const rest = await prisma.$queryRaw<{ order_id: string; counted: boolean }[]>`
      SELECT order_id, counted FROM shop_day_orders
       WHERE shop_id = ${shopId} AND day = ${day} AND buyer_key = ${gone.buyer_key}
       ORDER BY created_at, order_id
    `
    const promote = ordersToPromote(rest.map(r => ({ orderId: r.order_id, counted: r.counted })))
    if (promote.length > 0) {
      await prisma.$executeRaw`
        UPDATE shop_day_orders SET counted = TRUE
         WHERE shop_id = ${shopId} AND day = ${day} AND order_id = ANY(${promote}::text[])
      `
    }
  }
  return removed.length > 0
}

/**
 * Brings the day counts in line with a website order's current state: a real order (paid,
 * or confirmed or later) is recorded for each shop it holds something of; one that is not
 * real any more (cancelled, or put back to pending and unpaid) is released. A product
 * with no shop counts for the house shop; without a house shop nothing is counted.
 *
 * An order is recorded on the day it is settled, and only when it was placed today or
 * yesterday (placedRecently): an older order with no row became real on a day that is over,
 * so marking last week's orders delivered does not fill today. A row that exists is never moved.
 *
 * It follows the order's items as well: a shop the order has a row for today and holds
 * nothing of any more (staff changed the items) is released.
 *
 * Best effort by contract: a failure is logged and never reaches the caller.
 */
export async function settleOrderCount(orderId: string, at: Date = new Date()): Promise<void> {
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        status: true, paymentStatus: true, userId: true, phone: true, createdAt: true,
        items: { select: { productId: true } },
      },
    })
    if (!order) return

    const house = await prisma.shop.findFirst({
      where: { slug: 'trendwave', vendor: { isPlatform: true } },
      select: { id: true },
    })
    if (!house) return

    const productIds = [...new Set(order.items.map(i => i.productId))]
    const products = productIds.length
      ? await prisma.product.findMany({ where: { id: { in: productIds } }, select: { shopId: true } })
      : []
    const shopIds = [...new Set(products.map(p => p.shopId ?? house.id))]
    const held = (await prisma.$queryRaw<{ shop_id: string }[]>`
      SELECT shop_id FROM shop_day_orders WHERE order_id = ${orderId} AND day = ${nepalDay(at)}
    `).map(r => r.shop_id)

    if (orderIsReal(order)) {
      if (placedRecently(order.createdAt, at)) {
        const digits = (order.phone ?? '').replace(/D/g, '')
        const buyerKey = order.userId ? order.userId : digits ? `phone:${digits}` : null
        for (const shopId of shopIds) await recordShopOrder(shopId, orderId, { buyerKey, at })
      }
      // Only when every product of the order was found: the shop of a deleted product is not
      // known, so its row stays.
      if (products.length === productIds.length) {
        for (const shopId of shopsToRelease(held, shopIds)) await releaseShopOrder(shopId, orderId, at)
      }
    } else {
      for (const shopId of new Set([...shopIds, ...held])) await releaseShopOrder(shopId, orderId, at)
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
