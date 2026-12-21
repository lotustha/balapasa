import { cache } from 'react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Prisma } from '@prisma/client'
import { PackageOpen, PauseCircle, CalendarDays } from 'lucide-react'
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
import { inOrderOf, rankedIds, storeMatchIds } from '@/lib/catalog/listing'
import { followerCount, getPublicShop, type PublicShopPage, upcomingHoliday } from '@/lib/catalog/shops'
import { NOT_TAKING_TITLE, notTakingLine, countText } from '@/lib/catalog/shop-face'
import {
  STORE_PAGE_SIZE, storeEmptyText, storeFiltered, storePageCount, storePageHref, storePageNumber, storeSort,
  type StoreParams, type StoreSort, closedForMode, storeDeal, storeUnder, dealsBand, newInStore, tileCount, type StoreDeal } from '@/lib/catalog/store-page'
import { shopTemplate, shopThemeNamed, storeBlocks, NEW_FROM } from '@/lib/catalog/shop-look'
import { shopThemeCss } from '@/lib/theme/css'
import { shopBestDeals, shopCategoryPictures, shopNewest } from '@/lib/catalog/store-sections'
import { getActiveTheme } from '@/lib/theme/server'
import type { Shell } from '@/lib/theme/presets'
import StoreFront from '@/components/shop/StoreFront'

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
  scope: ShopScope, shopId: string, v: { q: string; category: string; sort: StoreSort; page: number; deal?: StoreDeal | null; under?: number | null },
  /** The Marketplace page's request time: its cards then carry a live sale's end (a timer line). */
  now?: Date,
): Promise<{ products: CardProduct[]; total: number }> {
  // Every card here is this shop's, so the shop is not named again on each one.
  const card = (row: CardRow): CardProduct => {
    const base = {
      marketplace: scope.marketplace, tracked: true, platformShopIds: scope.platformShopIds, orderableShopIds: scope.sellingShopIds,
      closedForMode: closedForMode(scope.closed[shopId]),
    }
    const made = toCard(row, now ? { ...base, saleWindow: true, now } : base)
    delete made.shop
    return made
  }
  const select = PUBLIC_CARD_SELECT

  if (v.sort === 'best') {
    // The ranking, within this one shop. Every match is of the same shop, so there is no
    // follower lift to apply.
    const { ids, total } = await rankedIds(
      { shopId, search: v.q || undefined, category: v.category || undefined, deal: v.deal ?? undefined, under: v.under ?? undefined },
      { scope, within: 'visible', page: v.page, pageSize: STORE_PAGE_SIZE, now },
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
  // Market's quick filters and the deals band's "See all": a deal or a price ceiling, matched in
  // SQL (a share off compares two columns), then kept to the words' matches when there are any.
  if (v.deal || v.under) {
    const offer = await storeMatchIds({ shopId, deal: v.deal ?? undefined, under: v.under ?? undefined }, { scope, now })
    const words = where.id && typeof where.id === 'object' && 'in' in where.id ? new Set(where.id.in as string[]) : null
    where.id = { in: words ? offer.filter(id => words.has(id)) : offer }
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

/** A seller's unsaved choice, drawn in place of the saved appearance (the seller's preview only). */
export interface StoreLook { template: string | null; accent: string | null; logo: string | null; banner: string | null; themePreset?: string | null }

export async function ShopView({ scope, slug, searchParams, linkBase = '', preview = false, look, shell, viewOnly }: {
  scope: ShopScope
  slug: string
  searchParams: Record<string, string | undefined>
  linkBase?: string
  preview?: boolean
  /** Only the seller's preview passes this, with `shell`. */
  look?: StoreLook
  /** Only the seller's preview passes this ('marketplace'); everyone else gets the active theme's. */
  shell?: Shell
  /** The seller's preview: nothing on the page can be added, saved or followed. */
  viewOnly?: boolean
}) {
  const shop = await readShop(slug, scope)
  if (!shop) notFound()

  const layout = shell ?? (await getActiveTheme()).theme.shell
  // The shop's own theme (one of the six presets) re-skins its page only; the site header and
  // footer keep the site look. The seller's preview passes its unsaved choice in `look`.
  const preset = shopThemeNamed(look ? look.themePreset : shop.themePreset)
  const themeCss = preset ? shopThemeCss(preset, shop.id, layout) : ''
  const themed = (node: React.ReactNode) => themeCss
    ? <div data-shop-scope={shop.id}><style dangerouslySetInnerHTML={{ __html: themeCss }} />{node}</div>
    : node
  if (layout === 'marketplace') {
    return themed(<MarketStore scope={scope} shop={shop} searchParams={searchParams} linkBase={linkBase} preview={preview} look={look} viewOnly={viewOnly} />)
  }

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
  const now = new Date()
  const announcement = await upcomingHoliday(scope, shop, closedReason, now)
  const totalPages = storePageCount(total)
  const allCount = categories.reduce((sum, c) => sum + c.count, 0)
  const href = (overrides: Partial<Record<keyof StoreParams, string>> = {}) => storePageHref(linkBase, shop.slug, params, overrides)
  const empty = storeEmptyText({ shopHasProducts, filtered })

  return themed(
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
                {notTakingLine(closedReason, shop.name, { until: taking?.until, held: taking?.held, beforeHoliday: taking?.beforeHoliday, now })}
                {shopHasProducts && ' You can still open a product and save it for later.'}
              </p>
            </div>
          </section>
        )}

        {announcement && (
          <p data-holiday-announcement className="mt-4 flex items-start gap-2 text-sm font-semibold leading-relaxed text-slate-700">
            <CalendarDays size={16} className="mt-0.5 shrink-0 text-slate-500" aria-hidden="true" />
            <span className="min-w-0 break-words">{announcement}</span>
          </p>
        )}

        {shopHasProducts && (
          <div className="mt-5 sm:mt-6">
            <ShopSearch slug={shop.slug} shopName={shop.name} params={params}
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

/** A cover is drawn only from a file of this site (the upload route's re-encoded picture). */
function localFile(src: string | null | undefined): string | null {
  return typeof src === 'string' && src.startsWith('/') && !src.startsWith('//') ? src : null
}

/**
 * The Marketplace store page: the same reads as the Classic one, plus the shop's appearance
 * and, for an unfiltered first page, the section reads every design shares (on sale, newest).
 * storeBlocks decides the blocks; StoreFront draws exactly those.
 */
async function MarketStore({ scope, shop, searchParams, linkBase, preview, look, viewOnly }: {
  scope: ShopScope
  shop: PublicShopPage
  searchParams: Record<string, string | undefined>
  linkBase: string
  preview: boolean
  look?: StoreLook
  viewOnly?: boolean
}) {
  const params: StoreParams = {
    q: (searchParams.q ?? '').trim().slice(0, 80) || undefined,
    category: searchParams.category || undefined,
    sort: searchParams.sort || undefined,
    page: searchParams.page || undefined,
    deal: storeDeal(searchParams.deal) ?? undefined,
    under: storeUnder(searchParams.under) ? String(storeUnder(searchParams.under)) : undefined,
  }
  const sort = storeSort(params.sort)
  const page = storePageNumber(params.page)
  const deal = storeDeal(params.deal)
  const under = storeUnder(params.under)
  const narrowed = !!(params.q || params.category || deal || under)
  const filtered = storeFiltered(params)
  // This page is rendered per request: the request's time decides which sales are live.
  const now = new Date()

  const template = shopTemplate(look ? look.template : shop.pageTemplate)
  const accent = look ? look.accent : shop.accent
  const logo = look ? look.logo : shop.logo
  const banner = localFile(look ? look.banner : shop.banner)

  const [{ products, total }, categories, followers] = await Promise.all([
    getProducts(scope, shop.id, { q: params.q ?? '', category: params.category ?? '', sort, page, deal, under }, now),
    getCategories(scope, shop.id),
    followerCount(shop.id),
  ])
  // The shop's products with nothing filtered: the grid's own total unless words or a category narrowed it.
  const shopTotal = narrowed ? await prisma.product.count({ where: shopProducts(scope, shop.id) }) : total
  const taking = shopTaking(scope, shop.id)
  const closedReason = taking && !taking.takingOrders ? (taking.reason ?? 'not-open') : null
  const announcement = await upcomingHoliday(scope, shop, closedReason, now)

  const sections = !filtered && shopTotal > 0
  // The categories with the most of the shop's products, as many as the tiles draw.
  const topCategories = [...categories].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  const tiles = topCategories.slice(0, tileCount(categories.length))
  // The popular row: the first five of the grid's own ranking, on the unfiltered first page only.
  const best = !filtered ? products.slice(0, 5) : null
  // The products on sale with the biggest shares off, for the deals band to pick from. The newest
  // are read ten deep so New in store can leave out the popular row's five and still fill a row.
  const [sale, newestRead, pictures] = await Promise.all([
    sections ? shopBestDeals(scope, shop.id, 20, now) : null,
    sections ? shopNewest(scope, shop.id, NEW_FROM, now) : null,
    sections && tiles.length > 0 ? shopCategoryPictures(scope, shop.id, tiles.map(c => c.slug)) : null,
  ])
  const band = sale ? dealsBand(sale.products) : null
  const newest = newestRead ? newInStore(newestRead, best ?? [], 5) : null

  const blocks = storeBlocks({
    template, hasBanner: !!banner, closed: !!closedReason, filtered,
    products: shopTotal, onSale: band ? band.items.length : 0, categories: tiles.length,
  })

  // A shop that is not taking orders lists its products with no add button on any card.
  const held = (list: CardProduct[]) => closedReason ? list.map(p => ({ ...p, canOrder: false as const })) : list

  return (
    <StoreFront
      shop={{
        name: shop.name, slug: shop.slug, logo, accent, banner,
        productCount: shop.productCount, ratingAvg: shop.ratingAvg, ratingCount: shop.ratingCount,
        joined: shop.publicSince ? shop.publicSince.toISOString() : null,
      }}
      template={template}
      blocks={blocks}
      followers={followers}
      closedReason={closedReason}
      closedLine={closedReason ? notTakingLine(closedReason, shop.name, { until: taking?.until, held: taking?.held, beforeHoliday: taking?.beforeHoliday, now }) : null}
      announcement={announcement}
      shopHasProducts={shopTotal > 0}
      params={params}
      linkBase={linkBase}
      preview={preview}
      viewOnly={viewOnly === true}
      products={held(products)}
      total={total}
      page={page}
      totalPages={storePageCount(total)}
      categories={categories}
      allCount={categories.reduce((sum, c) => sum + c.count, 0)}
      sale={sale && band ? { products: held(band.items), endsAt: band.items.map(p => p.saleEndsAt).filter((e): e is string => typeof e === 'string').sort()[0] ?? null, title: band.title, deal: band.kind } : null}
      newest={newest ? held(newest) : null}
      best={best ? held(best) : null}
      categoryTiles={sections ? tiles.map(c => ({ ...c, picture: pictures?.[c.slug] ?? null })) : []}
    />
  )
}
