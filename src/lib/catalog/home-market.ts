import 'server-only'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { PUBLIC_CARD_SELECT, PUBLIC_PRODUCT_SELECT, PUBLIC_SHOP_SELECT, toPublicProduct } from '@/lib/catalog/public-product'
import { FEATURED_WHERE, listSql, listWhere } from '@/lib/catalog/scope'
import { orderSpotlight, type SpotlightPick } from '@/lib/catalog/hero-picks-rules'
import { blockFor, type ShopScope } from '@/lib/catalog/shop-state'
import { inOrderOf, rankedRow } from '@/lib/catalog/listing'
import { pickCategoryRows } from '@/lib/catalog/home-market-rules'
import { PER_SHOP_IN_ROW } from '../../../scripts/catalog/rank.mjs'
import { spreadShops } from '../../../scripts/catalog/listing-rules.mjs'
import { liveCustomSlides, SPOTLIGHT_MAX_CUSTOM, type HomeSpotlight } from '@/lib/site-settings-shared'
import type { CardProduct } from '@/lib/catalog/public-product'
import type { SpotlightSlide } from '@/components/home/market/types'

// The storefront's shared reads of deals, trending products and best-selling categories. Each
// was the body of a route or a page (GET /api/deals, GET /api/products/trending,
// GET /api/categories?sort=sales, the /deals page); they live here so the Marketplace home page
// can run them on the server when it is built. The routes and the page call them and answer
// exactly what they answered before. Each throws on a database failure: the caller decides what
// a failure looks like (the routes keep their own answers for it).

// ── Deal of the day (GET /api/deals) ─────────────────────────────────────────

const DEAL_SELECT = {
  id: true, name: true, slug: true, price: true, salePrice: true,
  salePriceStartsAt: true, salePriceExpiresAt: true,
  stock: true, saleInitialStock: true, maxPerCustomerOnSale: true,
  images: true, brand: true, description: true, shopId: true,
  shop: { select: PUBLIC_SHOP_SELECT },
} as const

export type DealRow = Prisma.ProductGetPayload<{ select: typeof DEAL_SELECT }>

/**
 * The current Deal of the Day: the product flagged with `isDealOfTheDay=true` whose sale window
 * is currently live, or null. If several are flagged (shouldn't happen: see only-one-DOTD
 * enforcement in the products PATCH/POST handlers), the highest discount wins.
 */
export async function dealOfDay(scope: ShopScope): Promise<DealRow | null> {
  const now = new Date()
  const candidates = await prisma.product.findMany({
    where: {
      isActive:       true,
      isDealOfTheDay: true,
      salePrice:      { not: null },
      AND: [
        { OR: [{ salePriceExpiresAt: null }, { salePriceExpiresAt: { gt:  now } }] },
        { OR: [{ salePriceStartsAt:  null }, { salePriceStartsAt:  { lte: now } }] },
        listWhere(scope),
      ],
    },
    select: DEAL_SELECT,
  })

  if (candidates.length === 0) return null

  // Highest discount wins when more than one slips through.
  return candidates.reduce((best, p) => {
    const discount = (p.price - (p.salePrice ?? p.price)) / p.price
    const bestDiscount = (best.price - (best.salePrice ?? best.price)) / best.price
    return discount > bestDiscount ? p : best
  })
}

// ── Flash deals (the /deals page) ────────────────────────────────────────────

// With the marketplace on, the list holds at most three deals of one shop while others have
// deals. It is picked from the ids of the live sales, at most this many.
const SPREAD_POOL = 1000

/** Products on a live sale, ending soonest first (spread across shops with the marketplace on), at most `take`. */
export async function flashDeals(scope: ShopScope, take: number) {
  const now = new Date()
  const where = {
    isActive:  true,
    salePrice: { not: null },
    AND: [
      { OR: [{ salePriceExpiresAt: null }, { salePriceExpiresAt: { gt:  now } }] },
      { OR: [{ salePriceStartsAt:  null }, { salePriceStartsAt:  { lte: now } }] },
      listWhere(scope),
    ],
  }
  if (scope.marketplace) {
    // The same deals in the same order (ending soonest first), one shop kept to three places.
    const pool = await prisma.product.findMany({
      where,
      orderBy: [
        { salePriceExpiresAt: { sort: 'asc', nulls: 'last' } },
        { updatedAt: 'desc' },
        { id: 'asc' },
      ],
      select: { id: true, shopId: true },
      take: SPREAD_POOL,
    })
    const ids = spreadShops(pool, { take, houseShopId: scope.houseShopId, perShop: PER_SHOP_IN_ROW }).map(p => p.id)
    const rows = await prisma.product.findMany({ where: { id: { in: ids }, AND: where }, select: PUBLIC_CARD_SELECT })
    return inOrderOf(ids, rows)
  }
  return prisma.product.findMany({
    where,
    orderBy: [
      { salePriceExpiresAt: { sort: 'asc',  nulls: 'last' } },  // ending soonest first
      { updatedAt:          'desc' },
    ],
    select: PUBLIC_CARD_SELECT,
    take,
  })
}

// ── Spotlight (the home banner) ──────────────────────────────────────────────

/** Slides the banner shows at most, custom ones included. */
export const SPOTLIGHT_SLIDES = 4
// How many candidates of each kind the rule picks from.
const SPOTLIGHT_FEATURED_POOL = 60
const SPOTLIGHT_SALES_POOL = 200

export type SpotlightRow = Prisma.ProductGetPayload<{ select: typeof PUBLIC_CARD_SELECT }>

/**
 * The banner's product slides, at most `take`: featured products (ranked) and live sales of open
 * shops, ordered and filtered by orderSpotlight (hero-picks-rules.ts).
 */
export async function spotlightPicks(
  scope: ShopScope,
  opts: { take: number; excludeId: string | null; now: Date },
): Promise<SpotlightPick<SpotlightRow>[]> {
  if (opts.take <= 0) return []
  const { now } = opts
  const [featured, sales] = await Promise.all([
    prisma.product.findMany({
      where:   { isActive: true, AND: [FEATURED_WHERE, listWhere(scope)] },
      orderBy: [{ rankScore: 'desc' }, { id: 'asc' }],
      select:  PUBLIC_CARD_SELECT,
      take:    SPOTLIGHT_FEATURED_POOL,
    }),
    prisma.product.findMany({
      where: {
        isActive:  true,
        salePrice: { not: null },
        AND: [
          { OR: [{ salePriceExpiresAt: null }, { salePriceExpiresAt: { gt:  now } }] },
          { OR: [{ salePriceStartsAt:  null }, { salePriceStartsAt:  { lte: now } }] },
          listWhere(scope),
        ],
      },
      orderBy: [{ rankScore: 'desc' }, { id: 'asc' }],
      select:  PUBLIC_CARD_SELECT,
      take:    SPOTLIGHT_SALES_POOL,
    }),
  ])
  return orderSpotlight({ featured, sales }, {
    now, take: opts.take, excludeId: opts.excludeId, marketplace: scope.marketplace, houseShopId: scope.houseShopId,
  })
}

// ── Trending (GET /api/products/trending) ────────────────────────────────────
//
// Score formula:
//
//   score =
//     sales_7d       * W_SALES_7D    // recent purchase velocity
//     sales_30d      * W_SALES_30D   // sustained momentum
//     quality        * W_QUALITY     // rating × ln(reviews+1)
//     conversion     * W_CONVERSION  // Bayesian-smoothed (sold ÷ viewed)
//     ln(views+1)    * W_VIEWS       // total exposure signal
//     recency_decay  * W_RECENCY     // new product bonus, decays over ~15 days
//     has_deal       * W_DEAL        // discount conversion boost
//
// Conversion rate uses Bayesian smoothing (prior = 5% at 100 views) so a product with 1 view +
// 1 sale doesn't outrank one with 1000 views + 400 sales.

const W_SALES_7D    = 3.0   // 7-day velocity — strongest signal
const W_SALES_30D   = 1.2   // 30-day momentum
const W_QUALITY     = 2.0   // rating × ln(reviews+1)
const W_CONVERSION  = 5.0   // Bayesian conversion rate — highest weight (efficiency signal)
const W_VIEWS       = 1.5   // ln(views+1) — exposure/interest
const W_RECENCY     = 1.8   // new product decay (halves every ~15 days)
const W_DEAL        = 1.5   // discount boost

// Bayesian prior: assume 5% baseline CR over 100 impressions
const CR_PRIOR_VIEWS = 100
const CR_PRIOR_SALES = 5

const TOP_N = 5

export type TrendingRow = Prisma.ProductGetPayload<{ select: typeof PUBLIC_PRODUCT_SELECT }>

/**
 * The top five by the trending score, as rows, and the time they were scored at. Never sample
 * products. `take` is for the home page's banner hero, which fills a row of six; every other
 * caller leaves it out and gets the five it always got.
 */
export async function trendingRows(scope: ShopScope, take: number = TOP_N): Promise<{ now: Date; rows: TrendingRow[] }> {
  const now      = new Date()
  const day7ago  = new Date(now.getTime() - 7  * 86400000)
  const day30ago = new Date(now.getTime() - 30 * 86400000)

  // OrderItem has no Prisma relation back to Product (intentional — no FK constraint)
  // so we query sales counts separately via raw SQL
  const [products, sales7dRows, sales30dRows, salesAllRows] = await Promise.all([
    prisma.product.findMany({
      where: { isActive: true, stock: { gt: 0 }, AND: listWhere(scope) },
      select: PUBLIC_PRODUCT_SELECT,
    }),

    prisma.$queryRaw<{ product_id: string; qty: bigint }[]>`
      SELECT oi.product_id, SUM(oi.quantity) AS qty
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE o.created_at >= ${day7ago} AND o.shop_id IS NULL
      GROUP BY oi.product_id
    `,

    prisma.$queryRaw<{ product_id: string; qty: bigint }[]>`
      SELECT oi.product_id, SUM(oi.quantity) AS qty
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE o.created_at >= ${day30ago} AND o.shop_id IS NULL
      GROUP BY oi.product_id
    `,

    // All-time sales — needed for conversion rate
    prisma.$queryRaw<{ product_id: string; qty: bigint }[]>`
      SELECT oi.product_id, SUM(oi.quantity) AS qty
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE o.shop_id IS NULL
      GROUP BY oi.product_id
    `,
  ])

  const sales7d   = new Map(sales7dRows.map(r   => [r.product_id, Number(r.qty)]))
  const sales30d  = new Map(sales30dRows.map(r  => [r.product_id, Number(r.qty)]))
  const salesAll  = new Map(salesAllRows.map(r  => [r.product_id, Number(r.qty)]))

  const scored = products.map(p => {
    const totalSold = salesAll.get(p.id) ?? 0

    // Bayesian-smoothed conversion rate: prevents 1-view/1-sale = 100% CR
    // Prior belief: 5% CR over 100 views (industry-typical for e-commerce)
    const smoothedCR = (totalSold + CR_PRIOR_SALES) / (p.viewCount + CR_PRIOR_VIEWS)

    const quality  = p.rating * Math.log(p.reviewCount + 1)
    const exposure = Math.log(p.viewCount + 1)
    const daysSinceCreated = (now.getTime() - p.createdAt.getTime()) / 86400000
    const recency  = Math.exp(-0.046 * daysSinceCreated)
    const hasDeal  = p.salePrice !== null ? 1 : 0

    const score =
      (sales7d.get(p.id) ?? 0) * W_SALES_7D   +
      (sales30d.get(p.id) ?? 0) * W_SALES_30D +
      quality     * W_QUALITY     +
      smoothedCR  * W_CONVERSION  +
      exposure    * W_VIEWS       +
      recency     * W_RECENCY     +
      hasDeal     * W_DEAL

    return { row: p, score }
  })

  const rows = scored
    .sort((a, b) => b.score - a.score)
    .slice(0, take)
    .map(({ row }) => row)
  return { now, rows }
}

/** The trending route's list: the top five as public products. */
export async function trending(scope: ShopScope): Promise<Record<string, unknown>[]> {
  const { now, rows } = await trendingRows(scope)
  // The sale price is sent as stored: this list never checked the sale window.
  return rows.map(row => toPublicProduct(row, { now, takingOrders: blockFor(scope, row.shopId) === null, maskEndedSale: false, marketplace: scope.marketplace }))
}

// ── Best-selling categories (GET /api/categories?sort=sales) ─────────────────

export interface TopCategory {
  id: string
  name: string
  slug: string
  color: string
  icon: string | null
  image: string | null
  sales: number
  previewImages: string[]
  _count: { products: number }
}

/** Categories with products a shopper can list, most sold in seven days first, up to `limit`. */
export async function topCategories(scope: ShopScope, limit: number): Promise<TopCategory[]> {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const rows = await prisma.$queryRaw<{
    id: string; name: string; slug: string; color: string
    icon: string | null; image: string | null
    product_count: bigint; sales: bigint
  }[]>(Prisma.sql`
    SELECT c.id, c.name, c.slug, c.color, c.icon, c.image,
           COUNT(DISTINCT p.id) FILTER (WHERE p.is_active = true AND ${listSql(scope, 'p')}) AS product_count,
           COALESCE(SUM(oi.quantity), 0) AS sales
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id
    LEFT JOIN order_items oi ON oi.product_id = p.id
      -- House sales only. The lines of a seller's order are not the platform's sales.
      AND EXISTS (SELECT 1 FROM orders h WHERE h.id = oi.order_id AND h.shop_id IS NULL)
    LEFT JOIN orders o ON o.id = oi.order_id
      AND o.created_at >= ${weekAgo}
    GROUP BY c.id, c.name, c.slug, c.color, c.icon, c.image
    -- Popular first (7-day sales); break ties by catalogue depth then name
    -- so the shown set is stable instead of arbitrary DB order when many
    -- categories have no recent sales (e.g. a new store).
    ORDER BY sales DESC, product_count DESC, c.name ASC
    LIMIT ${limit}
  `)
  // Fetch up to 4 latest product preview images per visible category so
  // the homepage can render a 2x2 collage instead of a single icon.
  const ids = rows.map(r => r.id)
  const previewLists = ids.length
    ? await Promise.all(ids.map(id =>
        prisma.product.findMany({
          where:   { categoryId: id, isActive: true, images: { isEmpty: false }, AND: listWhere(scope) },
          orderBy: { createdAt: 'desc' },
          take:    4,
          select:  { images: true },
        }).catch(() => [] as { images: string[] }[]),
      ))
    : []
  const previewByCategory = new Map<string, string[]>()
  ids.forEach((id, i) => {
    const imgs = previewLists[i]
      .map(p => p.images[0])
      .filter((x): x is string => !!x)
    previewByCategory.set(id, imgs.slice(0, 4))
  })

  return rows
    .filter(r => Number(r.product_count) > 0)
    .map(r => ({
      id:    r.id,
      name:  r.name,
      slug:  r.slug,
      color: r.color,
      icon:  r.icon,
      image: r.image,
      sales: Number(r.sales),
      previewImages: previewByCategory.get(r.id) ?? [],
      _count: { products: Number(r.product_count) },
    }))
}

// ── Category rows (the Marketplace home page only) ───────────────────────────

const ROW_CATEGORIES = 3
const ROW_MIN = 4
const ROW_TAKE = 6
// The newest products of a category the row is ranked from.
const ROW_CANDIDATES = 60

export type CategoryCardRow = Prisma.ProductGetPayload<{ select: typeof PUBLIC_CARD_SELECT }>

/**
 * A row for each of the three best-selling categories, up to six products each, ranked
 * (at most three of one shop); a category with fewer than four products a shopper can list is
 * skipped and the next one takes its place.
 */
export async function categoryRows(scope: ShopScope, categories?: TopCategory[]): Promise<{ category: TopCategory; products: CategoryCardRow[] }[]> {
  // A few more than three, so a thin category can be skipped.
  const top = (categories ?? await topCategories(scope, 8)).slice(0, ROW_CATEGORIES + 5)
  const lists = await Promise.all(top.map(async c => {
    const candidates = await prisma.product.findMany({
      where:   { categoryId: c.id, isActive: true, AND: listWhere(scope) },
      orderBy: [{ rankScore: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
      select:  { id: true },
      take:    ROW_CANDIDATES,
    })
    if (candidates.length < ROW_MIN) return [c.id, [] as CategoryCardRow[]] as const
    const ids = await rankedRow(candidates.map(p => p.id), { scope, take: ROW_TAKE })
    const rows = await prisma.product.findMany({
      where:  { id: { in: ids }, isActive: true, AND: listWhere(scope) },
      select: PUBLIC_CARD_SELECT,
    })
    return [c.id, inOrderOf(ids, rows)] as const
  }))
  return pickCategoryRows(top, new Map(lists), { rows: ROW_CATEGORIES, min: ROW_MIN, take: ROW_TAKE })
}

/**
 * The home banner's slides: the admin's picture slides first, then products picked by
 * spotlightPicks when the automatic banner is on (never `excludeId`, the deal of the day shown
 * beside it). The home page and the app's store config both read it, so they show the same slides.
 */
export async function homeSpotlight(
  spotlight: HomeSpotlight,
  scope: ShopScope | null,
  opts: { now: Date; excludeId: string | null; card: (row: SpotlightRow) => CardProduct },
): Promise<SpotlightSlide[]> {
  const custom: SpotlightSlide[] = liveCustomSlides(spotlight).slice(0, SPOTLIGHT_MAX_CUSTOM)
    .map(s => ({ kind: 'custom', image: s.image, href: s.href, alt: s.alt.trim() }))
  const picks = scope && spotlight.auto
    ? await spotlightPicks(scope, { take: SPOTLIGHT_SLIDES - custom.length, excludeId: opts.excludeId, now: opts.now }).catch(() => [])
    : []
  return [...custom, ...picks.map((p): SpotlightSlide => ({ kind: 'product', label: p.label, product: opts.card(p.product) }))]
}
