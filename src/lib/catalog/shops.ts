import 'server-only'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { ShopScope } from '@/lib/catalog/shop-state'

// Public shop reads. A shop reaches a customer only through PUBLIC_SHOP_PAGE_SELECT (or the
// four-column PUBLIC_SHOP_SELECT on a product), and only when the scope says it is visible.

/**
 * What a store page, the directory and the followed list may show of a shop. Never the tier
 * (it orders lists and is not shown to customers), the pickup address, the phone, the price
 * rule, the daily limit or anything of the vendor.
 */
export const PUBLIC_SHOP_PAGE_SELECT = {
  id: true, name: true, slug: true, logo: true, publicSince: true, featured: true,
  productCount: true, ratingAvg: true, ratingCount: true,
} as const

/** A shop as the public sees it on its own page. */
export type PublicShopPage = Prisma.ShopGetPayload<{ select: typeof PUBLIC_SHOP_PAGE_SELECT }>

/** One shop by slug; null unless it is visible in this scope (open or closed). */
export async function getPublicShop(slug: string, scope: ShopScope): Promise<PublicShopPage | null> {
  if (!slug || scope.pageShopIds.length === 0) return null
  return prisma.shop.findFirst({
    where: { slug, id: { in: scope.pageShopIds } },
    select: PUBLIC_SHOP_PAGE_SELECT,
  })
}

/**
 * Every visible shop: featured first (unless `featuredFirst` is false), then the higher tier,
 * then more followers. The tier is read by the ORDER BY only; it is not selected.
 */
export async function listPublicShops(
  scope: ShopScope,
  opts: { featuredFirst?: boolean; take?: number } = {},
): Promise<PublicShopPage[]> {
  if (scope.pageShopIds.length === 0) return []
  const orderBy: Prisma.ShopOrderByWithRelationInput[] = [
    { tier: 'desc' }, { follows: { _count: 'desc' } }, { createdAt: 'asc' }, { id: 'asc' },
  ]
  if (opts.featuredFirst !== false) orderBy.unshift({ featured: 'desc' })
  return prisma.shop.findMany({
    where: { id: { in: scope.pageShopIds } },
    select: PUBLIC_SHOP_PAGE_SELECT,
    orderBy,
    ...(opts.take && opts.take > 0 ? { take: Math.floor(opts.take) } : {}),
  })
}

/** How many customers follow a shop. The number is public; who they are is shown to nobody. */
export function followerCount(shopId: string): Promise<number> {
  return prisma.shopFollow.count({ where: { shopId } })
}

/** The follower counts of several shops; a shop nobody follows is 0. */
export async function followerCounts(shopIds: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const id of shopIds) out[id] = 0
  if (shopIds.length === 0) return out
  const rows = await prisma.shopFollow.groupBy({ by: ['shopId'], where: { shopId: { in: shopIds } }, _count: { _all: true } })
  for (const r of rows) out[r.shopId] = r._count._all
  return out
}
