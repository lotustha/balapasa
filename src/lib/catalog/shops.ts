import 'server-only'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { ShopScope } from '@/lib/catalog/shop-state'
import { shopListOrder } from '@/lib/catalog/shop-order'

// Public shop reads. A shop reaches a customer only through PUBLIC_SHOP_PAGE_SELECT (or the
// five-column PUBLIC_SHOP_SELECT on a product), and only when the scope says it is visible.

/**
 * What a store page, the directory and the followed list may show of a shop. Never the tier
 * (it orders lists and is not shown to customers), the pickup address, the phone, the price
 * rule, the daily limit or anything of the vendor.
 */
export const PUBLIC_SHOP_PAGE_SELECT = {
  id: true, name: true, slug: true, logo: true, publicSince: true, featured: true,
  productCount: true, ratingAvg: true, ratingCount: true,
  banner: true, pageTemplate: true, accent: true,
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
 * then more counted followers (shopListOrder). The tier is read for the order only: the rows
 * that are returned come from the public select, which does not hold it.
 */
export async function listPublicShops(
  scope: ShopScope,
  opts: { featuredFirst?: boolean; take?: number } = {},
): Promise<PublicShopPage[]> {
  if (scope.pageShopIds.length === 0) return []
  const [order, followers] = await Promise.all([
    prisma.shop.findMany({
      where: { id: { in: scope.pageShopIds } },
      select: { id: true, featured: true, tier: true, createdAt: true },
    }),
    followerCounts(scope.pageShopIds),
  ])
  let ids = shopListOrder(order, followers, { featuredFirst: opts.featuredFirst !== false })
  if (opts.take && opts.take > 0) ids = ids.slice(0, Math.floor(opts.take))
  if (ids.length === 0) return []
  const rows = await prisma.shop.findMany({ where: { id: { in: ids } }, select: PUBLIC_SHOP_PAGE_SELECT })
  const byId = new Map(rows.map(r => [r.id, r]))
  return ids.flatMap(id => byId.get(id) ?? [])
}

/**
 * How many customers follow a shop. The number is public; who they are is shown to nobody.
 *
 * Only a follower who has verified their email or has had an order delivered is counted.
 * Registering takes any made-up email and signs the caller in at once, so a count of bare
 * follow rows is a number a seller could write for themselves, and it orders the directory.
 * A follow from any other account still works for that customer (their "following" list and
 * row); it is only not counted in public.
 */
export async function followerCount(shopId: string): Promise<number> {
  return (await followerCounts([shopId]))[shopId] ?? 0
}

/** The counted followers of several shops (see followerCount); a shop with none is 0. */
export async function followerCounts(shopIds: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const id of shopIds) out[id] = 0
  if (shopIds.length === 0) return out
  const rows = await prisma.$queryRaw<Array<{ shop_id: string; followers: number }>>`
    SELECT f.shop_id, COUNT(*)::int AS followers
      FROM shop_follows f
      JOIN profiles u ON u.id = f.user_id
     WHERE f.shop_id = ANY(${shopIds}::text[])
       AND (u.email_verified_at IS NOT NULL
            OR EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id AND o.status = 'DELIVERED'))
     GROUP BY f.shop_id`
  for (const r of rows) out[r.shop_id] = Number(r.followers) || 0
  return out
}
