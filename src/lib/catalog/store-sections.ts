import 'server-only'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { PUBLIC_CARD_SELECT, toCard, type CardProduct, type CardRow } from '@/lib/catalog/public-product'
import { visibleWhere } from '@/lib/catalog/scope'
import type { ShopScope } from '@/lib/catalog/shop-state'
import { inOrderOf, rankedIds, storeDealIds } from '@/lib/catalog/listing'
import { storeCollections } from '@/lib/catalog/store-page'

// The section reads of a Marketplace store page (Deals first's "On sale now" and "New from this
// shop", Collections' category sections). Every read takes the shop's own page filter, the
// "things already held" one (visibleWhere plus the shop), so a closed shop's sections still list
// its products, as its grid does. ShopView calls them only for an unfiltered first page of a
// template that shows them. The store page is rendered per request, so the time of the request
// decides which sales are live. The four designs (shop/templates) read the same: the deals band from
// shopOnSale, "New in store" from shopNewest, and the category tiles' pictures.

function shopProducts(scope: ShopScope, shopId: string): Prisma.ProductWhereInput {
  return { isActive: true, AND: [visibleWhere(scope), { shopId }] }
}

/** A card of this shop's page: the shop is not named again on each one, and a live sale has its end. */
function storeCard(scope: ShopScope, now: Date) {
  return (row: CardRow): CardProduct => {
    const made = toCard(row, { marketplace: scope.marketplace, tracked: true, platformShopIds: scope.platformShopIds, orderableShopIds: scope.sellingShopIds, saleWindow: true, now })
    delete made.shop
    return made
  }
}

/** The shop's products on a live sale, ending soonest first, and the soonest real end time. */
export async function shopOnSale(scope: ShopScope, shopId: string, take: number, now: Date): Promise<{ products: CardProduct[]; endsAt: string | null }> {
  const rows = await prisma.product.findMany({
    where: {
      AND: [
        shopProducts(scope, shopId),
        { salePrice: { not: null } },
        { OR: [{ salePriceExpiresAt: null }, { salePriceExpiresAt: { gt: now } }] },
        { OR: [{ salePriceStartsAt: null }, { salePriceStartsAt: { lte: now } }] },
      ],
    },
    select: PUBLIC_CARD_SELECT,
    orderBy: [{ salePriceExpiresAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
    take,
  })
  // A sale price at or above the price is no sale.
  const products = rows.map(storeCard(scope, now)).filter(p => typeof p.salePrice === 'number' && p.salePrice < p.price)
  const endsAt = products.map(p => p.saleEndsAt).filter((e): e is string => typeof e === 'string').sort()[0] ?? null
  return { products, endsAt }
}

/**
 * The shop's products on a live sale, biggest share off first (the deals band picks from these),
 * and the soonest real end time among them.
 */
export async function shopBestDeals(scope: ShopScope, shopId: string, take: number, now: Date): Promise<{ products: CardProduct[]; endsAt: string | null }> {
  const ids = await storeDealIds(shopId, { scope, take, now })
  const rows = ids.length
    ? await prisma.product.findMany({ where: { AND: [shopProducts(scope, shopId), { id: { in: ids } }] }, select: PUBLIC_CARD_SELECT })
    : []
  // A sale price at or above the price is no sale.
  const products = inOrderOf(ids, rows).map(storeCard(scope, now)).filter(p => typeof p.salePrice === 'number' && p.salePrice < p.price)
  const endsAt = products.map(p => p.saleEndsAt).filter((e): e is string => typeof e === 'string').sort()[0] ?? null
  return { products, endsAt }
}

/** The shop's newest products. */
export async function shopNewest(scope: ShopScope, shopId: string, take: number, now: Date): Promise<CardProduct[]> {
  const rows = await prisma.product.findMany({
    where: shopProducts(scope, shopId),
    select: PUBLIC_CARD_SELECT,
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take,
  })
  return rows.map(storeCard(scope, now))
}

/**
 * A picture for each of the given categories of this shop: the first picture of its best-ranked
 * product there that has one. A category with no pictured product is left out (its tile then
 * draws its letter).
 */
export async function shopCategoryPictures(scope: ShopScope, shopId: string, slugs: readonly string[]): Promise<Record<string, string>> {
  if (slugs.length === 0) return {}
  const rows = await prisma.product.findMany({
    where: { AND: [shopProducts(scope, shopId), { category: { slug: { in: [...slugs] } } }, { images: { isEmpty: false } }] },
    select: { images: true, category: { select: { slug: true } } },
    orderBy: [{ rankScore: 'desc' }, { id: 'asc' }],
    distinct: ['categoryId'],
  })
  const out: Record<string, string> = {}
  for (const r of rows) if (r.category && r.images[0] && !out[r.category.slug]) out[r.category.slug] = r.images[0]
  return out
}

export interface StoreCollection { name: string; slug: string; count: number; products: CardProduct[] }

/**
 * The shop's categories with three or more of its products, most products first, at most four,
 * each with up to five of its products in ranked order (the first is the section's lead).
 */
export async function shopCollections(
  scope: ShopScope, shopId: string, categories: readonly { name: string; slug: string; count: number }[], now: Date,
): Promise<StoreCollection[]> {
  const picked = storeCollections(categories)
  const card = storeCard(scope, now)
  const out = await Promise.all(picked.map(async c => {
    const { ids } = await rankedIds({ shopId, category: c.slug }, { scope, within: 'visible', page: 1, pageSize: 5 })
    const rows = ids.length
      ? await prisma.product.findMany({ where: { ...shopProducts(scope, shopId), id: { in: ids } }, select: PUBLIC_CARD_SELECT })
      : []
    return { name: c.name, slug: c.slug, count: c.count, products: inOrderOf(ids, rows).map(card) }
  }))
  return out.filter(c => c.products.length > 0)
}
