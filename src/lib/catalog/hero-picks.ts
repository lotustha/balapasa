import 'server-only'
import { prisma } from '@/lib/prisma'
import { PUBLIC_CARD_SELECT, toCard, type CardProduct } from '@/lib/catalog/public-product'
import { getShopScope, listWhere } from '@/lib/catalog/scope'
import { trendingRows } from '@/lib/catalog/home-market'
import { orderHeroPicks } from '@/lib/catalog/hero-picks-rules'

// The products under the banner hero's headline, read when the home page is built. The order is
// orderHeroPicks (hero-picks-rules.ts); the rows are read with the public card select and leave
// through toCard, like every other home shelf, so nothing staff-only is in the page.

/** Six fill one desktop row; a phone shows the first four, two to a row. */
export const HERO_PICKS = 6

// Live sales read to pick from: a few more than the row, since "a lower price" is checked after the read.
const SALE_POOL = HERO_PICKS * 4

const HERO_SELECT = { ...PUBLIC_CARD_SELECT, isDealOfTheDay: true } as const

/**
 * The hero's cards: the deal of the day, then live sales (ending soonest first), then the most
 * popular products (the trending score). Only active, unblocked, in-stock products of shops the
 * public may list. A read that fails costs its group; with nothing to show the answer is empty
 * and the hero is its headline alone.
 */
export async function readHeroPicks(take: number = HERO_PICKS): Promise<CardProduct[]> {
  const scope = await getShopScope().catch(() => null)
  if (!scope) return []
  // The time the page is built: a sale whose dates are not live then is not a sale on the cards.
  const now = new Date()
  const [sales, popular] = await Promise.all([
    prisma.product.findMany({
      where: {
        isActive: true,
        salePrice: { not: null },
        AND: [
          { OR: [{ salePriceExpiresAt: null }, { salePriceExpiresAt: { gt: now } }] },
          { OR: [{ salePriceStartsAt: null }, { salePriceStartsAt: { lte: now } }] },
          { OR: [{ trackInventory: false }, { stock: { gt: 0 } }] },
          listWhere(scope),
        ],
      },
      orderBy: [
        { isDealOfTheDay: 'desc' },
        { salePriceExpiresAt: { sort: 'asc', nulls: 'last' } },
        { updatedAt: 'desc' },
        { id: 'asc' },
      ],
      select: HERO_SELECT,
      take: SALE_POOL,
    }).catch(() => []),
    trendingRows(scope, take).then(t => t.rows).catch(() => []),
  ])

  // Several flagged (it should not happen): the biggest discount is the deal, as on GET /api/deals.
  const discount = (p: { price: number; salePrice: number | null }) => (p.price - (p.salePrice ?? p.price)) / p.price
  const deal = sales.filter(p => p.isDealOfTheDay).reduce<(typeof sales)[number] | null>(
    (best, p) => (best === null || discount(p) > discount(best) ? p : best), null)

  return orderHeroPicks({ deal, sales, popular }, { now, take }).map(row => toCard(row, {
    marketplace: scope.marketplace, tracked: true,
    platformShopIds: scope.platformShopIds, orderableShopIds: scope.sellingShopIds,
    saleWindow: true, now,
  }))
}
