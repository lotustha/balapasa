import { cache } from 'react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Prisma } from '@prisma/client'
import { PackageOpen, PauseCircle } from 'lucide-react'
import ProductCard from '@/components/ui/ProductCard'
import CategoryChips, { type ChipCategory } from '@/components/ui/CategoryChips'
import ShopHeader from '@/components/shop/ShopHeader'
import ShopSearch from '@/components/shop/ShopSearch'
import { Pagination } from '@/components/shop/ProductsListing'
import { prisma } from '@/lib/prisma'
import { searchMatches, logSearch } from '@/lib/product-search'
import { PUBLIC_CARD_SELECT, toCard, type CardProduct, type CardRow } from '@/lib/catalog/public-product'
import { visibleWhere } from '@/lib/catalog/scope'
import { shopTaking, type ShopScope } from '@/lib/catalog/shop-state'
import { inOrderOf, rankedIds } from '@/lib/catalog/listing'
import { followerCount, getPublicShop, type PublicShopPage } from '@/lib/catalog/shops'
import { NOT_TAKING_TITLE, notTakingLine, countText } from '@/lib/catalog/shop-face'
import {
  STORE_PAGE_SIZE, storeEmptyText, storePageCount, storePageHref, storePageNumber, storeSort,
  type StoreParams, type StoreSort,
} from '@/lib/catalog/store-page'

// The body of a shop's store page, for the scope it is given: the page hands it the request's
// scope, the admin preview (Task 21) another, with `linkBase` so that its links stay inside
// the preview.
//
// A shop's own page lists its products whenever the shop is visible, open or closed for the
// day: every read here takes the "things already held" filter, never the browsing one. A
// customer who arrives from the shops they follow can still save something for tomorrow.

/** One shop by slug, read once per request: the page's metadata asks for it too. */
export const readShop = cache((slug: string, scope: ShopScope): Promise<PublicShopPage | null> => getPublicShop(slug, scope))

/** The shop's active products, whatever today's state of the shop. */
function shopProducts(scope: ShopScope, shopId: string): Prisma.ProductWhereInput {
  return { isActive: true, AND: [visibleWhere(scope), { shopId }] }
}

const ORDER_BY: Record<Exclude<StoreSort, 'best'>, Prisma.ProductOrderByWithRelationInput[]> = {
  'newest':     [{ createdAt: 'desc' }, { id: 'asc' }],
  'price-asc':  [{ price: 'asc' }, { id: 'asc' }],
  'price-desc': [{ price: 'desc' }, { id: 'asc' }],
  'rating':     [{ rating: 'desc' }, { reviewCount: 'desc' }, { id: 'asc' }],
}

async function getProducts(
  scope: ShopScope, shopId: string, v: { q: string; category: string; sort: StoreSort; page: number },
): Promise<{ products: CardProduct[]; total: number }> {
  // Every card here is this shop's, so the shop is not named again on each one.
  const card = (row: CardRow): CardProduct => {
    const made = toCard(row, { marketplace: scope.marketplace, tracked: true, platformShopIds: scope.platformShopIds })
    delete made.shop
    return made
  }
  const select = PUBLIC_CARD_SELECT

  if (v.sort === 'best') {
    // The ranking, within this one shop. Every match is of the same shop, so there is no
    // follower lift to apply.
    const { ids, total } = await rankedIds(
      { shopId, search: v.q || undefined, category: v.category || undefined },
      { scope, within: 'visible', page: v.page, pageSize: STORE_PAGE_SIZE },
    )
    const rows = ids.length
      ? await prisma.product.findMany({ where: { ...shopProducts(scope, shopId), id: { in: ids } }, select })
      : []
    if (v.q && v.page === 1) logSearch(v.q, total)
    return { products: inOrderOf(ids, rows).map(card), total }
  }

  const where: Prisma.ProductWhereInput = shopProducts(scope, shopId)
  if (v.category) where.category = { slug: v.category }
  if (v.q) {
    const matches = await searchMatches(v.q, { shopIds: scope.pageShopIds, noShop: scope.noShop.visible, shopId })
    where.id = { in: matches.map(m => m.id) }
  }
  const [rows, total] = await prisma.$transaction([
    prisma.product.findMany({ where, select, orderBy: ORDER_BY[v.sort], skip: (v.page - 1) * STORE_PAGE_SIZE, take: STORE_PAGE_SIZE }),
    prisma.product.count({ where }),
  ])
  if (v.q && v.page === 1) logSearch(v.q, total)
  return { products: rows.map(card), total }
}

/** The categories this shop has products in, with how many. */
async function getCategories(scope: ShopScope, shopId: string): Promise<ChipCategory[]> {
  const mine = shopProducts(scope, shopId)
  const rows = await prisma.category.findMany({
    where:  { products: { some: mine } },
    select: { name: true, slug: true, _count: { select: { products: { where: mine } } } },
  })
  return rows.map(r => ({ name: r.name, slug: r.slug, count: r._count.products }))
}

export async function ShopView({ scope, slug, searchParams, linkBase = '', preview = false }: {
  scope: ShopScope
  slug: string
  searchParams: Record<string, string | undefined>
  linkBase?: string
  preview?: boolean
}) {
  const shop = await readShop(slug, scope)
  if (!shop) notFound()

  const params: StoreParams = {
    q: (searchParams.q ?? '').trim().slice(0, 80) || undefined,
    category: searchParams.category || undefined,
    sort: searchParams.sort || undefined,
    page: searchParams.page || undefined,
  }
  const sort = storeSort(params.sort)
  const page = storePageNumber(params.page)
  const filtered = !!(params.q || params.category)

  const [{ products, total }, categories, followers] = await Promise.all([
    getProducts(scope, shop.id, { q: params.q ?? '', category: params.category ?? '', sort, page }),
    getCategories(scope, shop.id),
    followerCount(shop.id),
  ])
  // Asked only about an empty grid: does the shop have any product at all?
  const shopHasProducts = total > 0 || (filtered || page > 1
    ? (await prisma.product.count({ where: shopProducts(scope, shop.id) })) > 0
    : false)

  const taking = shopTaking(scope, shop.id)
  const closedReason = taking && !taking.takingOrders ? (taking.reason ?? 'not-open') : null
  const totalPages = storePageCount(total)
  const allCount = categories.reduce((sum, c) => sum + c.count, 0)
  const href = (overrides: Partial<Record<keyof StoreParams, string>> = {}) => storePageHref(linkBase, shop.slug, params, overrides)
  const empty = storeEmptyText({ shopHasProducts, filtered })

  return (
    <div
      className="min-h-screen pb-16"
      style={{ background: 'linear-gradient(135deg, var(--th-wash-1) 0%, var(--th-wash-2) 40%, var(--th-wash-3) 70%, var(--th-wash-4) 100%)', overflowX: 'clip' }}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 sm:pt-8">
        <ShopHeader
          shop={{
            name: shop.name, slug: shop.slug, logo: shop.logo,
            productCount: shop.productCount, ratingAvg: shop.ratingAvg, ratingCount: shop.ratingCount,
            joined: shop.publicSince ? shop.publicSince.toISOString() : null,
          }}
          followers={followers}
          {...(preview ? { preview: true } : {})}
        />

        {closedReason && (
          <section aria-label={NOT_TAKING_TITLE} data-not-taking={closedReason}
            className="mt-4 flex gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:px-5">
            <PauseCircle size={22} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-heading text-base font-bold leading-snug text-amber-900">{NOT_TAKING_TITLE}</p>
              <p className="mt-1 text-sm leading-relaxed text-amber-900">
                {notTakingLine(closedReason, shop.name)}
                {shopHasProducts && ' You can still open a product and save it for later.'}
              </p>
            </div>
          </section>
        )}

        {shopHasProducts && (
          <div className="mt-5 sm:mt-6">
            <ShopSearch key={`${params.q ?? ''}|${sort}`} slug={shop.slug} shopName={shop.name} params={params}
              {...(linkBase ? { linkBase } : {})} />
            <div className="mt-4">
              <CategoryChips
                key={params.category ?? ''}
                categories={categories}
                activeSlug={params.category ?? ''}
                totalCount={allCount}
                hrefFor={category => href({ category })}
                foldAt={categories.length > 8 ? undefined : 0}
              />
            </div>
          </div>
        )}

        {products.length === 0 ? (
          <div className="mt-6 flex flex-col items-center justify-center rounded-3xl border border-slate-200 bg-surface/70 px-6 py-16 text-center sm:py-24">
            <PackageOpen size={48} className="mb-4 text-slate-300" aria-hidden="true" />
            <p className="font-heading text-lg font-bold text-slate-800 sm:text-xl">
              {params.q && shopHasProducts ? `${empty.title} "${params.q}"` : empty.title}
            </p>
            <p className="mt-2 text-sm text-slate-600">{empty.hint}</p>
            {empty.clear && (
              <Link href={storePageHref(linkBase, shop.slug, {})}
                className="mt-6 inline-flex min-h-11 items-center rounded-2xl bg-primary px-5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-dark cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2">
                See all of this shop
              </Link>
            )}
          </div>
        ) : (
          <>
            {filtered && (
              <p className="mb-3 text-sm text-slate-600" role="status">
                {params.q ? `${countText(total, 'result')} for "${params.q}"` : countText(total, 'product')}
              </p>
            )}
            <div className="th-grid" data-shop-grid={shop.slug}>
              {products.map((product, i) => (
                <ProductCard key={product.id} product={product} priority={i < 4} {...(linkBase ? { linkBase } : {})} />
              ))}
            </div>
          </>
        )}

        <Pagination page={page} totalPages={totalPages} pageUrl={p => href({ page: p > 1 ? String(p) : '' })} />
      </div>
    </div>
  )
}
