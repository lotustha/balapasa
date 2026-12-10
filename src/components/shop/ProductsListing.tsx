import { Suspense } from 'react'
import Link from 'next/link'
import ProductCard from '@/components/ui/ProductCard'
import type { Product } from '@/components/ui/ProductCard'
import ProductSidebar from '@/components/ui/ProductSidebar'
import CategoryChips, { type ChipCategory } from '@/components/ui/CategoryChips'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { searchProductIds, logSearch } from '@/lib/product-search'
import { PUBLIC_CARD_SELECT, toCard, type CardRow } from '@/lib/catalog/public-product'
import { listWhere } from '@/lib/catalog/scope'
import type { ShopScope } from '@/lib/catalog/shop-state'
import { inOrderOf, rankedIds } from '@/lib/catalog/listing'
import { followedShopIds } from '@/lib/catalog/follows'
import { usesRanking } from '../../../scripts/catalog/listing-rules.mjs'
import { listSlot, sponsoredTurn } from '@/lib/vendor-orders/sponsored'
import { SLOTS, placeInList } from '../../../scripts/catalog/sponsored.mjs'
import { PackageOpen, ChevronLeft, ChevronRight, X, SearchX } from 'lucide-react'
import { getActiveTheme } from '@/lib/theme/server'
import { searchPublicShops } from '@/lib/catalog/shops'
import { activeFilters, filterCount, priceValue, resultsHref, sortOptions, sortValue, type ResultsParams } from '@/lib/market/filters'
import { Btn, Crumbs, EmptyState, Pager } from '@/components/market/ui'
import ResultsTools, { ReadMore, ResultsFilters } from '@/components/market/ResultsLeaves'
import ShopStrip from '@/components/market/ShopStrip'

// The body of the /products page: everything the page did, for the scope it is given.
// With the marketplace off the HTML is what the page always rendered.

const PAGE_SIZE = 24

// ── Mock data (used when DB not connected) ──────────────────────────────────
const ALL_MOCK: Product[] = [
  { id: '1',  name: 'AirPods Pro Max Clone',     slug: 'airpods-pro-max',   price: 8500,  salePrice: 6800, images: ['https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=400&h=400&fit=crop'],  rating: 4.5, reviewCount: 234, isNew: false, brand: 'SoundX',     stock: 15, category: { name: 'Gadgets'     } },
  { id: '2',  name: 'Smart Watch Series X',       slug: 'smart-watch-x',    price: 12000, salePrice: null, images: ['https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=400&h=400&fit=crop'],  rating: 4.7, reviewCount: 189, isNew: true,  brand: 'WearTech',   stock: 8,  category: { name: 'Electronics' } },
  { id: '3',  name: 'CeraVe Foaming Cleanser',   slug: 'cerave-cleanser',   price: 1200,  salePrice: 980,  images: ['https://images.unsplash.com/photo-1556228578-8c89e6adf883?w=400&h=400&fit=crop'],  rating: 4.9, reviewCount: 512, isNew: false, brand: 'CeraVe',     stock: 42, category: { name: 'Beauty'      } },
  { id: '4',  name: 'Matte Liquid Lipstick Set', slug: 'matte-lipstick-set', price: 850,  salePrice: 650,  images: ['https://images.unsplash.com/photo-1585771724684-38269d6639fd?w=400&h=400&fit=crop'],  rating: 4.6, reviewCount: 328, isNew: true,  brand: 'GlowCo',     stock: 30, category: { name: 'Beauty'      } },
  { id: '5',  name: 'RGB Mechanical Keyboard',   slug: 'rgb-keyboard',      price: 4500,  salePrice: 3800, images: ['https://images.unsplash.com/photo-1587829741301-dc798b83add3?w=400&h=400&fit=crop'],  rating: 4.4, reviewCount: 91,  isNew: false, brand: 'KeyMaster',  stock: 12, category: { name: 'Electronics' } },
  { id: '6',  name: 'Vitamin C Serum 30ml',      slug: 'vitamin-c-serum',   price: 1800,  salePrice: null, images: ['https://images.unsplash.com/photo-1620916566398-39f1143ab7be?w=400&h=400&fit=crop'],  rating: 4.8, reviewCount: 445, isNew: true,  brand: 'GlowLab',    stock: 25, category: { name: 'Beauty'      } },
  { id: '7',  name: 'USB-C Fast Charger 65W',    slug: 'usb-c-charger-65w', price: 1500,  salePrice: 1200, images: ['https://images.unsplash.com/photo-1558618666-fcd25c85cd64?w=400&h=400&fit=crop'],  rating: 4.3, reviewCount: 167, isNew: false, brand: 'PowerBoost', stock: 50, category: { name: 'Gadgets'     } },
  { id: '8',  name: 'Niacinamide 10% Serum',     slug: 'niacinamide-serum', price: 1600,  salePrice: 1100, images: ['https://images.unsplash.com/photo-1608248543803-ba4f8c70ae0b?w=400&h=400&fit=crop'],  rating: 4.7, reviewCount: 389, isNew: false, brand: 'The INKEY',  stock: 35, category: { name: 'Beauty'      } },
  { id: '9',  name: 'Bluetooth Speaker Pro',     slug: 'bluetooth-speaker', price: 3200,  salePrice: 2500, images: ['https://images.unsplash.com/photo-1608043152269-423dbba4e7e1?w=400&h=400&fit=crop'],  rating: 4.2, reviewCount: 143, isNew: false, brand: 'SoundBlast', stock: 20, category: { name: 'Gadgets'     } },
  { id: '10', name: 'Foundation Stick SPF30',    slug: 'foundation-stick',  price: 1100,  salePrice: 880,  images: ['https://images.unsplash.com/photo-1631214499778-b49a5391a9b7?w=400&h=400&fit=crop'],  rating: 4.4, reviewCount: 201, isNew: false, brand: 'Fenty',      stock: 18, category: { name: 'Beauty'      } },
  { id: '11', name: 'Laptop Stand Aluminum',     slug: 'laptop-stand',      price: 2800,  salePrice: null, images: ['https://images.unsplash.com/photo-1593642632559-0c6d3fc62b89?w=400&h=400&fit=crop'],  rating: 4.6, reviewCount: 88,  isNew: true,  brand: 'DeskPro',    stock: 30, category: { name: 'Gadgets'     } },
  { id: '12', name: 'Retinol Night Cream',       slug: 'retinol-cream',     price: 2200,  salePrice: 1650, images: ['https://images.unsplash.com/photo-1617897903246-719242758050?w=400&h=400&fit=crop'],  rating: 4.7, reviewCount: 334, isNew: false, brand: 'SkinFix',    stock: 22, category: { name: 'Beauty'      } },
  { id: '13', name: 'Wireless Gaming Mouse',     slug: 'gaming-mouse',      price: 5500,  salePrice: 4200, images: ['https://images.unsplash.com/photo-1527864550417-7fd91fc51a46?w=400&h=400&fit=crop'],  rating: 4.5, reviewCount: 112, isNew: true,  brand: 'GamerTech',  stock: 18, category: { name: 'Electronics' } },
  { id: '14', name: 'Rose Water Toner 200ml',    slug: 'rose-water-toner',  price: 680,   salePrice: 520,  images: ['https://images.unsplash.com/photo-1571781926291-c477ebfd024b?w=400&h=400&fit=crop'],  rating: 4.6, reviewCount: 267, isNew: false, brand: 'Plum',       stock: 55, category: { name: 'Beauty'      } },
  { id: '15', name: '4K Action Camera',          slug: '4k-action-camera',  price: 18500, salePrice: null, images: ['https://images.unsplash.com/photo-1516035069371-29a1b244cc32?w=400&h=400&fit=crop'],  rating: 4.8, reviewCount: 76,  isNew: true,  brand: 'ActionPro',  stock: 10, category: { name: 'Electronics' } },
  { id: '16', name: 'Smart LED Desk Lamp',       slug: 'smart-desk-lamp',   price: 2200,  salePrice: 1800, images: ['https://images.unsplash.com/photo-1507473885765-e6ed057f782c?w=400&h=400&fit=crop'],  rating: 4.3, reviewCount: 95,  isNew: false, brand: 'BrightLife', stock: 27, category: { name: 'Gadgets'     } },
]

// ── Types ────────────────────────────────────────────────────────────────────
export interface ListingParams {
  category?: string; search?: string; sort?: string; featured?: string
  minPrice?: string; maxPrice?: string; onSale?: string; flash?: string; isNew?: string
  inStock?: string
  page?: string
}

const FILTER_KEYS = ['category', 'search', 'sort', 'featured', 'minPrice', 'maxPrice', 'onSale', 'flash', 'isNew', 'inStock'] as const

export function titleFromSlug(slug: string): string {
  return slug.split('-').filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}

// Listing URL with the current filters, minus `page`, with `overrides` applied (empty value removes a key).
function listingUrl(params: ListingParams, overrides: Partial<Record<(typeof FILTER_KEYS)[number] | 'page', string>> = {}, base = ''): string {
  const sp = new URLSearchParams()
  for (const k of FILTER_KEYS) if (params[k]) sp.set(k, params[k]!)
  for (const [k, v] of Object.entries(overrides)) {
    if (v) sp.set(k, v)
    else sp.delete(k)
  }
  const q = sp.toString()
  return `${base}/products${q ? `?${q}` : ''}`
}

// ── Data fetching ────────────────────────────────────────────────────────────
// `market` (the Marketplace layout only): the price fields have no ceiling, so a blank highest
// price filters nothing, and a price that is not a whole amount above zero is ignored. Without it
// the prices are read exactly as before (a blank highest price is NPR 50,000).
async function getProducts(params: ListingParams, scope: ShopScope, viewerId: string | null, market = false): Promise<{ products: Product[]; total: number }> {
  const minP = market ? priceValue(params.minPrice) ?? 0 : Number(params.minPrice ?? 0)
  const maxP = market ? priceValue(params.maxPrice) ?? Infinity : Number(params.maxPrice ?? 50000)
  const page = Math.max(1, Number(params.page ?? 1))
  const skip = (page - 1) * PAGE_SIZE

  try {
    // Only what a card shows reaches the page (and so the HTML): this grid's cards know
    // whether stock is tracked, as before.
    const select = PUBLIC_CARD_SELECT
    // With the marketplace on each card also carries its shop, and whether it can be ordered.
    const card = (row: CardRow) => toCard(row, { marketplace: scope.marketplace, tracked: true, platformShopIds: scope.platformShopIds, orderableShopIds: scope.sellingShopIds })

    // The marketplace's own order: ranked, when no other sort was asked for. Everything
    // below this block is the single-seller listing, untouched.
    if (usesRanking({ marketplace: scope.marketplace, sort: params.sort })) {
      // The follower lift is for a signed-in customer's search: the page shell hands the
      // viewer over only then. A read that fails costs the lift, not the page.
      const followed = params.search && viewerId
        ? await followedShopIds(viewerId).catch(() => [] as string[])
        : undefined
      const filters = {
        category: params.category || undefined,
        featured: params.featured === 'true',
        isNew:    params.isNew    === 'true',
        onSale:   params.onSale   === 'true',
        inStock:  params.inStock  === 'true',
        flash:    params.flash    === 'true',
        minPrice: minP,
        maxPrice: maxP,
        search:   params.search || undefined,
      }
      const ranked = await rankedIds(filters, { scope, page, pageSize: PAGE_SIZE, followedShopIds: followed })
      const { total } = ranked
      // Page 1 of a category or a search: the sponsored products whose turn it is, chosen with
      // this list's own conditions, as extra cards at their positions. With no running booking
      // `turn` is empty and the page is exactly the ranked page. The total and paging do not move.
      const slot = listSlot({ category: filters.category, search: filters.search, featured: filters.featured, flash: filters.flash, page })
      const turn = slot ? await sponsoredTurn(slot, { filters: { ...filters, search: undefined }, search: filters.search, now: new Date(), scope }) : []
      const placed = slot && turn.length
        ? placeInList(ranked.ids, turn.map(t => t.productId as string), SLOTS[slot].positions)
        : { ids: ranked.ids, sponsoredIds: new Set<string>() }
      const ids = placed.ids
      const rows = ids.length
        ? await prisma.product.findMany({ where: { id: { in: ids }, isActive: true, AND: listWhere(scope) }, select })
        : []
      if (params.search && page === 1) logSearch(params.search, total)
      return {
        products: inOrderOf(ids, rows).map(row => (placed.sponsoredIds.has(row.id) ? { ...card(row), sponsored: true as const } : card(row))),
        total,
      }
    }

    // A browsing list: active products of shops that are open.
    const and: Prisma.ProductWhereInput[] = [listWhere(scope)]
    const where: Record<string, unknown> = { isActive: true, AND: and }
    if (params.category)          where.category  = { slug: params.category }
    if (params.featured === 'true') where.isFeatured = true
    if (params.isNew    === 'true') where.isNew     = true
    if (params.onSale   === 'true') where.salePrice = { not: null }
    if (params.inStock  === 'true') where.stock     = { gt: 0 }
    if (params.flash    === 'true') {
      const now = new Date()
      where.salePrice = { not: null }
      and.push(
        { OR: [{ salePriceExpiresAt: null }, { salePriceExpiresAt: { gt:  now } }] },
        { OR: [{ salePriceStartsAt:  null }, { salePriceStartsAt:  { lte: now } }] },
      )
    }
    // Search goes through the shared ranked search; the other filters then narrow its matches.
    const matchIds = params.search ? await searchProductIds(params.search, { shopIds: scope.listShopIds, noShop: scope.noShop.listable }) : null
    if (matchIds) where.id = { in: matchIds }
    where.price = market && maxP === Infinity ? { gte: minP } : { gte: minP, lte: maxP }

    const orderBy: Record<string, string> =
      params.sort === 'price-asc'  ? { price:     'asc'  } :
      params.sort === 'price-desc' ? { price:     'desc' } :
      params.sort === 'rating'     ? { rating:    'desc' } :
      params.sort === 'popular'    ? { viewCount: 'desc' } :
      // 'newest' (explicit) + any unknown value falls through to createdAt desc
                                     { createdAt: 'desc' }

    // With a search and no explicit sort, keep the search's own order (best match first).
    if (matchIds && !params.sort) {
      const all = await prisma.product.findMany({ where, select })
      const rank = new Map(matchIds.map((id, i) => [id, i]))
      all.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
      if (page === 1) logSearch(params.search!, all.length)
      return { products: all.slice(skip, skip + PAGE_SIZE).map(card), total: all.length }
    }

    const [rows, total] = await prisma.$transaction([
      prisma.product.findMany({ where, orderBy, select, skip, take: PAGE_SIZE }),
      prisma.product.count({ where }),
    ])
    if (matchIds && page === 1) logSearch(params.search!, total)

    return { products: rows.map(card), total }
  } catch {
    let list = [...ALL_MOCK]
    if (params.category) list = list.filter(p => p.category?.name.toLowerCase() === params.category?.toLowerCase())
    if (params.search) {
      const q = params.search.toLowerCase()
      list = list.filter(p => p.name.toLowerCase().includes(q) || p.brand?.toLowerCase().includes(q))
    }
    if (params.isNew  === 'true') list = list.filter(p => p.isNew)
    if (params.onSale === 'true') list = list.filter(p => p.salePrice != null)
    if (params.inStock === 'true') list = list.filter(p => p.stock > 0)
    if (params.flash  === 'true') list = list.filter(p => p.salePrice != null)
    if (minP > 0)     list = list.filter(p => (p.salePrice ?? p.price) >= minP)
    if (maxP < 50000) list = list.filter(p => (p.salePrice ?? p.price) <= maxP)
    if (params.sort === 'price-asc')  list = list.sort((a, b) => (a.salePrice ?? a.price) - (b.salePrice ?? b.price))
    if (params.sort === 'price-desc') list = list.sort((a, b) => (b.salePrice ?? b.price) - (a.salePrice ?? a.price))
    if (params.sort === 'rating')     list = list.sort((a, b) => b.rating - a.rating)
    return { products: list.slice(skip, skip + PAGE_SIZE), total: list.length }
  }
}

async function getCategories(scope: ShopScope): Promise<ChipCategory[]> {
  try {
    const rows = await prisma.category.findMany({
      // Hide empty categories from the filter sidebar — only list categories
      // that have at least one active product (same rule the homepage's
      // /api/categories endpoint applies). A category with no purchasable
      // products is a dead-end filter, so we drop it here and on the homepage.
      where:   { products: { some: { isActive: true, AND: listWhere(scope) } } },
      select:  { name: true, slug: true, _count: { select: { products: { where: { isActive: true, AND: listWhere(scope) } } } } },
    })
    return rows.map(r => ({ name: r.name, slug: r.slug, count: r._count.products }))
  } catch {
    return []
  }
}

async function getCategoryIntro(slug: string | undefined): Promise<{ name: string; seoIntro: string } | null> {
  if (!slug) return null
  try {
    const cat = await prisma.category.findUnique({
      where:  { slug },
      select: { name: true, seoIntro: true },
    })
    if (!cat?.seoIntro) return null
    return { name: cat.name, seoIntro: cat.seoIntro }
  } catch {
    return null
  }
}

// ── Active filter chips ──────────────────────────────────────────────────────
function ActiveFilters({ params, categoryName, linkBase }: { params: ListingParams; categoryName: string | null; linkBase: string }) {
  const chips: { label: string; key: string }[] = []
  if (params.search)              chips.push({ label: `"${params.search}"`,                           key: 'search'   })
  if (params.category)            chips.push({ label: categoryName ?? titleFromSlug(params.category), key: 'category' })
  if (params.isNew   === 'true')  chips.push({ label: 'New Arrivals',                                 key: 'isNew'    })
  if (params.onSale  === 'true')  chips.push({ label: 'On Sale',                                      key: 'onSale'   })
  if (params.flash   === 'true')  chips.push({ label: 'Flash Deals',                                  key: 'flash'    })
  if (params.inStock === 'true')  chips.push({ label: 'In Stock',                                     key: 'inStock'  })
  if (Number(params.minPrice) > 0)       chips.push({ label: `From NPR ${Number(params.minPrice).toLocaleString()}`, key: 'minPrice' })
  if (Number(params.maxPrice) < 50000)   chips.push({ label: `To NPR ${Number(params.maxPrice).toLocaleString()}`,   key: 'maxPrice' })

  if (chips.length === 0) return null

  const removeUrl = (key: string) => listingUrl(params, { [key]: '' }, linkBase)

  return (
    <div className="flex flex-wrap gap-2 mb-5">
      {chips.map(({ label, key }) => (
        <Link key={key} href={removeUrl(key)} scroll={false}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-primary/10 text-primary rounded-full text-xs font-semibold hover:bg-primary/20 transition-colors cursor-pointer min-h-[36px]">
          {label} <X size={11} />
        </Link>
      ))}
    </div>
  )
}

// ── Pagination ───────────────────────────────────────────────────────────────
/** The page links under a grid. `pageUrl` gives the address of a page; a shop's store page shares it. */
export function Pagination({ page, totalPages, pageUrl }: { page: number; totalPages: number; pageUrl: (page: number) => string }) {
  if (totalPages <= 1) return null

  const pages: (number | 'ellipsis-start' | 'ellipsis-end')[] = []
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pages.push(i)
  } else {
    pages.push(1)
    if (page > 3) pages.push('ellipsis-start')
    for (let i = Math.max(2, page - 1); i <= Math.min(totalPages - 1, page + 1); i++) pages.push(i)
    if (page < totalPages - 2) pages.push('ellipsis-end')
    pages.push(totalPages)
  }

  const btnBase = 'flex items-center justify-center font-semibold text-sm transition-all duration-200 cursor-pointer'

  return (
    <div className="flex items-center justify-center gap-2 mt-10 flex-wrap">
      {page > 1 && (
        <Link href={pageUrl(page - 1)}
          className={`${btnBase} gap-1.5 px-4 py-2.5 glass-card rounded-2xl text-slate-600 hover:bg-surface/90`}>
          <ChevronLeft size={14} /> Prev
        </Link>
      )}

      {pages.map((p, i) =>
        typeof p === 'string' ? (
          <span key={p} className="text-slate-400 px-1 select-none">…</span>
        ) : (
          <Link key={p} href={pageUrl(p)}
            className={`${btnBase} w-10 h-10 rounded-2xl ${
              p === page
                ? 'bg-primary text-white shadow-lg shadow-primary/25'
                : 'glass-card text-slate-600 hover:bg-surface/90'
            }`}>
            {p}
          </Link>
        )
      )}

      {page < totalPages && (
        <Link href={pageUrl(page + 1)}
          className={`${btnBase} gap-1.5 px-4 py-2.5 glass-card rounded-2xl text-slate-600 hover:bg-surface/90`}>
          Next <ChevronRight size={14} />
        </Link>
      )}
    </div>
  )
}

// ── The listing ──────────────────────────────────────────────────────────────
/**
 * The body of /products for one scope. The page hands it the request's scope; the admin
 * preview (Task 21) hands it another, with `linkBase` so that its links stay in the preview.
 * `viewerId` is the signed-in customer when the follower lift may apply, otherwise null.
 */
export async function ProductsListing({ scope, searchParams, linkBase = '', viewerId = null }: {
  scope: ShopScope
  searchParams: Record<string, string | undefined>
  linkBase?: string
  viewerId?: string | null
}) {
  const params: ListingParams = searchParams
  // The layout in force (the same request-cached read the shop layout made). The Marketplace
  // results are their own arrangement; Classic renders below exactly as it always did.
  const { theme } = await getActiveTheme()
  if (theme.shell === 'marketplace') {
    return <MarketResults scope={scope} params={params} linkBase={linkBase} viewerId={viewerId} />
  }
  const [{ products, total }, categories, categoryIntro] = await Promise.all([
    getProducts(params, scope, viewerId),
    getCategories(scope),
    getCategoryIntro(params.category),
  ])

  const page       = Math.max(1, Number(params.page ?? 1))
  const totalPages = Math.ceil(total / PAGE_SIZE)

  const activeCategory = categories.find(c => c.slug === params.category) ?? null
  const allCount       = categories.reduce((sum, c) => sum + c.count, 0)

  const pageTitle = params.search
    ? `Results for "${params.search}"`
    : params.category
    ? activeCategory?.name ?? titleFromSlug(params.category)
    : 'All Products'

  return (
    <div
      className="min-h-screen"
      style={{ background:'linear-gradient(135deg, var(--th-wash-1) 0%, var(--th-wash-2) 40%, var(--th-wash-3) 70%, var(--th-wash-4) 100%)', overflowX: 'clip' }}
    >
      {/* Blob accents */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden" style={{ zIndex: 0 }}>
        <div className="blob absolute -top-20 -left-20 w-[420px] h-[420px] animate-blob-morph animate-blob-float-a"
          style={{ background:'#8B5CF6', opacity: 0.08, animationDelay: '0s' }} />
        <div className="blob absolute top-1/3 -right-10 w-[360px] h-[360px] animate-blob-morph animate-blob-float-b"
          style={{ background:'#06B6D4', opacity: 0.07, animationDelay: '2s' }} />
        <div className="blob absolute bottom-20 left-1/4 w-[380px] h-[380px] animate-blob-morph animate-blob-float-c"
          style={{ background:'#EC4899', opacity: 0.07, animationDelay: '1s' }} />
        <div className="blob absolute top-1/2 left-1/2 w-[280px] h-[280px] animate-blob-morph animate-blob-float-a"
          style={{ background:'#10B981', opacity: 0.06, animationDelay: '3s' }} />
      </div>

      {/* Page header */}
      <div className="relative z-10 glass-section">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-7">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[10px] sm:text-xs font-bold text-primary uppercase tracking-[0.2em] mb-1">Shop</p>
              <h1 className="font-heading font-extrabold text-2xl sm:text-3xl text-slate-900 truncate">{pageTitle}</h1>
              <p className="text-xs text-slate-400 font-medium mt-0.5 sm:hidden">
                {total} product{total !== 1 ? 's' : ''}
                {totalPages > 1 && <span className="ml-1.5 text-slate-300">· p.{page}/{totalPages}</span>}
              </p>
            </div>
            <p className="text-sm text-slate-400 font-medium hidden sm:block shrink-0">
              {total} product{total !== 1 ? 's' : ''}
              {totalPages > 1 && <span className="ml-2 text-slate-300">· page {page} of {totalPages}</span>}
            </p>
          </div>
        </div>
      </div>

      {/* Main layout */}
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <CategoryChips
          key={params.category ?? ''}
          categories={categories}
          activeSlug={params.category ?? ''}
          totalCount={allCount}
          hrefFor={slug => listingUrl(params, { category: slug }, linkBase)}
        />

        <div className="flex gap-7 items-stretch">

          {/* Sidebar */}
          <Suspense fallback={
            <div className="hidden lg:block w-72 shrink-0">
              <div className="glass-card p-5 h-96 skeleton-light rounded-3xl" />
            </div>
          }>
            {/* The prop is sent only when it is true, so the page's data is unchanged with the marketplace off. */}
            <ProductSidebar totalCount={total} {...(scope.marketplace ? { bestMatch: true } : {})} {...(linkBase ? { linkBase } : {})} />
          </Suspense>

          {/* Grid area */}
          <div className="flex-1 min-w-0">
            {categoryIntro && (
              <div className="mb-5 rounded-2xl bg-surface/70 backdrop-blur-sm ring-1 ring-white/80 p-4 sm:p-5 shadow-sm">
                <p className="text-[10px] font-bold text-primary uppercase tracking-[0.18em] mb-1">{categoryIntro.name}</p>
                <p className="text-sm text-slate-600 leading-relaxed">{categoryIntro.seoIntro}</p>
              </div>
            )}
            <ActiveFilters params={params} categoryName={activeCategory?.name ?? null} linkBase={linkBase} />

            {products.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-24 glass-card rounded-3xl animate-fade-in-up">
                <PackageOpen size={56} className="text-slate-200 mb-4" />
                <p className="font-heading font-bold text-xl text-slate-500 mb-2">No products found</p>
                <p className="text-slate-400 text-sm mb-6">Try adjusting your filters or search term</p>
                <Link href={`${linkBase}/products`}
                  className="px-5 py-2.5 bg-primary text-white rounded-2xl text-sm font-semibold hover:bg-primary-dark transition-colors cursor-pointer">
                  Clear all filters
                </Link>
              </div>
            ) : (
                <div className="th-grid th-grid-side">
                  {products.map((product, i) => (
                    <div key={product.id} className="animate-fade-in-up"
                      style={{ animationDelay: `${Math.min(i * 0.04, 0.32)}s` }}>
                      <ProductCard product={product} priority={i < 4} {...(linkBase ? { linkBase } : {})} />
                    </div>
                  ))}
                </div>
            )}
          </div>

        </div>

        {/* Pagination outside flex — sidebar stops at product grid bottom */}
        <Pagination page={page} totalPages={totalPages}
          pageUrl={p => listingUrl(params, { page: p > 1 ? String(p) : '' }, linkBase)} />
      </div>
    </div>
  )
}

// ── The Marketplace results ──────────────────────────────────────────────────
// The spec's "Search and category results": crumbs, title and count, the category's intro, the
// Products / Shops tabs and the shop strip (a search with the switch on), the tools (Filters and
// Sort), the active filters as chips, the filter column from 1024px, the grid and the pager.
// The reads are the listing's own; the only one added is the shop strip's, made only for a
// search with the switch on.

const RESULT_KEYS = ['category', 'search', 'sort', 'featured', 'minPrice', 'maxPrice', 'onSale', 'flash', 'isNew', 'inStock', 'page'] as const

/** Only the listing's own parameters, each as one string (a repeated parameter keeps its first). */
function resultParams(params: ListingParams): ResultsParams {
  const out: ResultsParams = {}
  const raw = params as Record<string, unknown>
  for (const k of RESULT_KEYS) {
    const v = raw[k]
    const s = Array.isArray(v) ? v[0] : v
    if (typeof s === 'string' && s !== '') out[k] = s
  }
  return out
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** A read of shops that fails costs the strip, not the page. */
async function matchingShops(scope: ShopScope, words: string | undefined) {
  if (!words || !scope.marketplace) return []
  return searchPublicShops(scope, words, { take: SHOP_STRIP_MAX }).catch(() => [])
}

const SHOP_STRIP_MAX = 3

async function MarketResults({ scope, params: rawParams, linkBase, viewerId }: {
  scope: ShopScope
  params: ListingParams
  linkBase: string
  viewerId: string | null
}) {
  const params = resultParams(rawParams)
  const base = `${linkBase}/products`
  const words = params.search?.trim() || undefined
  const [{ products, total }, categories, categoryIntro, shops] = await Promise.all([
    getProducts(params, scope, viewerId, true),
    getCategories(scope),
    getCategoryIntro(params.category),
    matchingShops(scope, words),
  ])

  const page       = Math.max(1, Math.floor(Number(params.page ?? 1)) || 1)
  const totalPages = Math.ceil(total / PAGE_SIZE)
  const activeCategory = categories.find(c => c.slug === params.category) ?? null
  const categoryName = activeCategory?.name ?? (params.category ? titleFromSlug(params.category) : null)
  const allCount = categories.reduce((sum, c) => sum + c.count, 0)

  const title = words ? `Results for “${words}”` : categoryName ?? 'All products'
  const chips = activeFilters(params, { base, categoryName })
  const count = filterCount(params)
  // searchPublicShops stops at three, so a third shop means "three or more": no exact number then.
  const exactShops = shops.length < SHOP_STRIP_MAX
  const countLine = plural(total, 'product', 'products') + (shops.length > 0 && exactShops ? ` and ${plural(shops.length, 'shop', 'shops')}` : '')
  // Only when some shop matched (a Shops tab that leads to nothing is no help). It leads to the
  // public directory, so the admin preview has no tabs.
  const tabs = !!words && scope.marketplace && !linkBase && shops.length > 0
  // "Clear all filters" keeps the words searched for and the order chosen: neither is a filter.
  const clearHref = resultsHref(base, { search: params.search, sort: params.sort }, {})
  const marketplace = scope.marketplace
  const filterProps = {
    params, base, marketplace,
    categories: categories.map(c => ({ slug: c.slug, name: c.name, count: c.count })),
    allCount,
    clearHref: count > 0 ? clearHref : null,
  }

  return (
    <div className="mk-wrap mk-res">
      <Crumbs items={[
        // The admin preview has no home page of its own: Home is the store's.
        { label: 'Home', href: '/' },
        words ? { label: 'Search' } : categoryName ? { label: 'All products', href: base } : { label: 'All products' },
        ...(!words && categoryName ? [{ label: categoryName }] : []),
      ]} />
      <div className="mk-res-head">
        <h1 className="mk-res-title">{title}</h1>
        <p className="mk-res-count">{countLine}</p>
        {categoryIntro && !words && <ReadMore text={categoryIntro.seoIntro} />}
      </div>

      {tabs && (
        <nav className="mk-tabs" aria-label="Result type">
          <Link href={resultsHref(base, params, { page: '' })} prefetch={false} aria-current="page">
            Products <span className="mk-tab-n">{total.toLocaleString('en-US')}</span>
          </Link>
          <Link href={`/shops?q=${encodeURIComponent(words)}`} prefetch={false}>
            Shops{shops.length > 0 && exactShops && <span className="mk-tab-n">{shops.length}</span>}
          </Link>
        </nav>
      )}

      {shops.length > 0 && <ShopStrip shops={shops} words={words!} exact={exactShops} linkBase={linkBase} />}

      <div className="mk-res-body">
        <aside className="mk-res-side" aria-label="Filters">
          <ResultsFilters {...filterProps} idPrefix="side" />
        </aside>
        <div className="mk-res-main">
          {/* Always in the same place, so the filter sheet stays open while its choices reload the list. */}
          <ResultsTools
            filters={filterProps}
            total={total}
            count={count}
            sort={sortValue(params, marketplace)}
            sortOptions={sortOptions(marketplace)}
          />
          {chips.length > 0 && (
            <ul className="mk-actf" aria-label="Active filters">
              {chips.map(c => (
                <li key={c.key}>
                  <Link href={c.removeHref} scroll={false} prefetch={false} aria-label={`Remove filter: ${c.label}`}
                    className="mk-chip mk-chip-ctl mk-chip-remove">
                    {c.label}<X size={16} strokeWidth={2} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {products.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title={words ? `No products match “${words}”` : 'No products match these filters'}
              actions={count > 0
                ? <Btn href={clearHref} variant="primary">Clear all filters</Btn>
                : <Btn href={base} variant="secondary">See all products</Btn>}
            >
              {count > 0
                ? 'Clear the filters to see more of what there is.'
                : words ? 'Check the spelling, or try a shorter or more general word.' : 'Nothing is listed here right now.'}
            </EmptyState>
          ) : (
            <div className="mk-grid mk-grid-side">
              {products.map((product, i) => (
                <ProductCard key={product.id} product={product} priority={i < 4} {...(linkBase ? { linkBase } : {})} />
              ))}
            </div>
          )}

          <Pager page={page} pages={totalPages} hrefFor={n => resultsHref(base, params, { page: String(n) })} />
        </div>
      </div>
    </div>
  )
}
