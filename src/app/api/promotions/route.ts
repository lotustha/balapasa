import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { PUBLIC_SHOP_SELECT, publicShop } from '@/lib/catalog/public-product'
import { getShopScope, listWhere } from '@/lib/catalog/scope'
import { blockFor } from '@/lib/catalog/shop-state'
import { inOrderOf } from '@/lib/catalog/listing'
import { PER_SHOP_IN_ROW } from '../../../../scripts/catalog/rank.mjs'
import { spreadShops } from '../../../../scripts/catalog/listing-rules.mjs'

// With the marketplace on, the flash row holds at most three products of one shop while
// others have deals. The row is picked from the ids of the live sales, at most this many.
const SPREAD_POOL = 1000

/**
 * GET /api/promotions
 * Returns:
 *  - flashSales: active products with salePrice and salePriceExpiresAt > now
 *  - publicCoupons: active coupons with no expiry or future expiry (public-safe fields only)
 *  - autoDiscountRules: a single unreachable rule (see below); real rules: /api/discount-rules
 */
export async function GET(req: NextRequest) {
  const limit = parseInt(req.nextUrl.searchParams.get('limit') ?? '20', 10)

  const now = new Date()
  const scope = await getShopScope()

  // Flash sales: salePrice set AND (no expiry OR expiry in the future)
  const flashWhere = {
    isActive:  true,
    salePrice: { not: null },
    OR: [
      { salePriceExpiresAt: null },
      { salePriceExpiresAt: { gt: now } },
    ],
    AND: listWhere(scope),
  }

  // Marketplace on: the same sales in the same order (soonest-expiring first), one shop kept
  // to three places. A limit that is not a number is left to the query, as before.
  let rowIds: string[] | null = null
  if (scope.marketplace && Number.isFinite(limit) && limit > 0) {
    const pool = await prisma.product.findMany({
      where: flashWhere,
      select: { id: true, shopId: true },
      orderBy: [{ salePriceExpiresAt: 'asc' }, { id: 'asc' }],
      take: SPREAD_POOL,
    })
    rowIds = spreadShops(pool, { take: limit, houseShopId: scope.houseShopId, perShop: PER_SHOP_IN_ROW }).map(p => p.id)
  }

  const [flashRead, coupons] = await Promise.all([
    prisma.product.findMany({
      where: rowIds ? { id: { in: rowIds }, AND: flashWhere } : flashWhere,
      select: {
        id: true, name: true, slug: true, price: true, salePrice: true, salePriceExpiresAt: true,
        images: true, stock: true, trackInventory: true, shopId: true,
        category: { select: { name: true, slug: true } },
        shop: { select: PUBLIC_SHOP_SELECT },
      },
      orderBy: { salePriceExpiresAt: 'asc' }, // soonest-expiring first
      take: limit,
    }),

    // Public coupons (active, not expired, not maxed out)
    prisma.coupon.findMany({
      where: {
        isActive: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: {
        id: true, code: true, type: true, value: true,
        minOrder: true, expiresAt: true, scope: true,
        maxUses: true, usedCount: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
  ])

  const flashProducts = rowIds ? inOrderOf(rowIds, flashRead) : flashRead

  // These quantity discounts were a fixed list that checkout never applied, so the app showed a
  // lower total than was charged. Installed apps read this key and fall back to that same list
  // when it is empty, so it now holds one rule no cart can reach. The real automatic discounts
  // are at /api/discount-rules, which the app now reads.
  const autoDiscountRules = [
    { id: 'none', label: '', minQty: 1_000_000, discountPct: 0 },
  ]

  return Response.json({
    flashSales: flashProducts.map(p => ({
      id:                p.id,
      name:              p.name,
      slug:              p.slug,
      price:             p.price,
      salePrice:         p.salePrice,
      salePriceExpiresAt:p.salePriceExpiresAt,
      images:            p.images,
      category:          p.category,
      stock:             p.stock,
      trackInventory:    p.trackInventory,
      shop:              publicShop(p.shop, scope.marketplace),
      takingOrders:      blockFor(scope, p.shopId) === null,
    })),
    coupons: coupons.map(c => ({
      ...c,
      // Don't expose internal fields; add human-readable discount label
      label: c.type === 'PERCENT'
        ? `${c.value}% off${c.minOrder ? ` on orders over Rs. ${c.minOrder}` : ''}`
        : `Rs. ${c.value} off${c.minOrder ? ` on orders over Rs. ${c.minOrder}` : ''}`,
      spotsLeft: c.maxUses != null ? Math.max(0, c.maxUses - c.usedCount) : null,
    })),
    autoDiscountRules,
  })
}
