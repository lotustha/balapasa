import 'server-only'
import { cache } from 'react'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/auth'
import { hasRole } from '@/lib/admin-access'
import {
  CHECKOUT_KEY, LIVE_KEY, buildScope, canOpen, nepalDay,
  type ScopeShop, type ShopFacts, type ShopScope,
} from '@/lib/catalog/shop-state'
import { SELLING_KEYS, parseSellingSettings } from '@/lib/vendor-orders/selling-settings'
import { TICK_KEY, TICK_FRESH_MINUTES, tickFresh } from '@/lib/vendor-orders/tick-rules'
import { holidayCutoffs } from '@/lib/catalog/holiday-cutoff'

// The per-request scope: which shops are visible, listable and orderable right now, and
// the filter every public product query takes from it. The rules are in shop-state.ts;
// this file only reads the rows and turns the scope into `where` fragments.
//
// If a query here throws, the error propagates. There is no "show everything" fallback,
// and legacy mode is not one: it is decided from rows that were read.

interface ShopRow {
  id: string
  slug: string
  status: ShopFacts['status']
  listed: boolean
  daily_order_limit: number | null
  catalog_synced_at: Date | null
  catalog_backfilled_at: Date | null
  vendor_status: ShopFacts['vendorStatus']
  is_platform: boolean
  banned: boolean
  holiday_start: string | null
  holiday_end: string | null
  maintenance_since: Date | null
  maintenance_until: Date | null
  maintenance_by: 'VENDOR' | 'ADMIN' | null
}

interface SellingRow { shop_id: string; selling: boolean; credit_short: boolean; backlog_full: boolean }

/**
 * Loads the scope, uncached. Two queries: every shop that can matter with its vendor, and
 * the setting; and a third, today's counts, only when listings are live (or the preview
 * forces them live). While they are not, no count changes any answer (shop-state.ts: no shop
 * is closed then; order-gate.test.mjs pins it), so the store that customers see with the
 * switch off does not depend on the day table at all. When the counts are needed and cannot
 * be read, the error propagates like any other here. The admin preview passes `forceLive`
 * and `alsoVisible`; everything public uses getShopScope().
 *
 * The second switch is read in the same query as the first, with the credit floor. Only when
 * both switches are on does one more query run: the selling facts of the sellers' shops. With
 * checkout off, or listings off (the preview's forced listings included), not one extra query
 * runs and no selling fact is set, so every answer is piece 3's.
 *
 * The shop's own modes (holiday, maintenance) come with the first query. Only when checkout is
 * live and a selling shop has a holiday still ahead are the two deadline settings read, for the
 * moment that shop stops taking new orders before it (holidayCutoffs). With no mode set nothing
 * more is read and every answer is what it was.
 */
export async function loadShopScope(opts: { forceLive?: boolean; alsoVisible?: string[] } = {}): Promise<ShopScope> {
  const now = new Date()
  const day = nepalDay(now)
  const [rows, setting] = await Promise.all([
    // A seller's archived shop is never public, so it is not read. The house shop is read
    // whatever its status: leaving it out would put the store in legacy mode. So is every
    // platform shop: a removed one is hidden like any archived shop, and its products stay
    // the platform's for staff to edit or delete (platformShopIds).
    prisma.$queryRaw<ShopRow[]>`
      SELECT s.id, s.slug, s.status::text AS status, s.listed, s.daily_order_limit,
             s.catalog_synced_at, s.catalog_backfilled_at,
             s.holiday_start, s.holiday_end, s.maintenance_since, s.maintenance_until, s.maintenance_by,
             v.status::text AS vendor_status, v.is_platform,
             (s.banned_at IS NOT NULL OR v.banned_at IS NOT NULL) AS banned
        FROM shops s
        JOIN vendors v ON v.id = s.vendor_id
       WHERE s.status <> 'ARCHIVED' OR s.slug = 'trendwave' OR v.is_platform
       ORDER BY s.created_at, s.id
    `,
    prisma.$queryRaw<{ key: string; value: string }[]>`
      SELECT key, value FROM app_settings WHERE key IN (${LIVE_KEY}, ${CHECKOUT_KEY}, ${SELLING_KEYS.floorRs}, ${TICK_KEY})
    `,
  ])

  const settings: Record<string, string> = {}
  for (const s of setting) settings[s.key] = s.value
  const live = settings[LIVE_KEY] === 'true'
  // Checkout is live only while the tick has run in the last hour: with the cron line missing, no
  // deadline would end an unanswered order, so no new seller order is taken (existing ones carry on).
  const checkout = live && settings[CHECKOUT_KEY] === 'true' && tickFresh(settings[TICK_KEY], now, TICK_FRESH_MINUTES)
  const today = new Map<string, number>()
  if (live || opts.forceLive === true) {
    const counts = await prisma.$queryRaw<{ shop_id: string; orders: number }[]>`
      SELECT shop_id, COUNT(*)::int AS orders
        FROM shop_day_orders
       WHERE day = ${day} AND counted
       GROUP BY shop_id
    `
    for (const c of counts) today.set(c.shop_id, Number(c.orders) || 0)
  }

  // Only with both switches on: whether each seller's shop is selling, whether its vendor's
  // available credit is at or below the floor (no account row is short), and whether its
  // unaccepted orders have reached its daily limit (no limit: never full).
  const sellingFacts = new Map<string, Pick<ShopFacts, 'selling' | 'creditShort' | 'backlogFull'>>()
  if (checkout) {
    const floorPaisa = parseSellingSettings({ [SELLING_KEYS.floorRs]: settings[SELLING_KEYS.floorRs] }).floorRs * 100
    const selling = await prisma.$queryRaw<SellingRow[]>`
      SELECT s.id AS shop_id,
             (s.selling_since IS NOT NULL) AS selling,
             (COALESCE(a.balance_paisa - a.held_paisa, 0) <= ${floorPaisa}) AS credit_short,
             (s.selling_since IS NOT NULL AND s.daily_order_limit IS NOT NULL
               AND (SELECT COUNT(*) FROM orders o WHERE o.shop_id = s.id AND o.status = 'PENDING') >= s.daily_order_limit) AS backlog_full
        FROM shops s
        JOIN vendors v ON v.id = s.vendor_id
        LEFT JOIN vendor_credit_accounts a ON a.vendor_id = v.id
       WHERE NOT v.is_platform AND s.status <> 'ARCHIVED'
    `
    for (const r of selling) {
      sellingFacts.set(r.shop_id, { selling: r.selling === true, creditShort: r.credit_short === true, backlogFull: r.backlog_full === true })
    }
  }

  // A selling shop with a holiday still ahead stops taking new orders before it, early enough
  // that an order placed now would not be due inside the holiday.
  const ahead = checkout
    ? rows.filter(r => r.holiday_start !== null && r.holiday_start > day && sellingFacts.get(r.id)?.selling === true)
    : []
  const cutoffs = ahead.length > 0 ? await holidayCutoffs(ahead.map(r => r.holiday_start as string)) : null
  const cutoffOf = new Map(ahead.map(r => [r.id, cutoffs?.get(r.holiday_start as string) ?? null]))

  const shops: ScopeShop[] = rows.map(r => ({
    id: r.id,
    slug: r.slug,
    catalogBackfilledAt: r.catalog_backfilled_at,
    facts: {
      status: r.status,
      listed: r.listed,
      vendorStatus: r.vendor_status,
      isPlatform: r.is_platform,
      dailyOrderLimit: r.daily_order_limit,
      ordersToday: today.get(r.id) ?? 0,
      catalogSyncedAt: r.catalog_synced_at,
      banned: r.banned,
      holidayStart: r.holiday_start,
      holidayEnd: r.holiday_end,
      holidayCutoff: cutoffOf.get(r.id) ?? null,
      maintenanceSince: r.maintenance_since,
      maintenanceUntil: r.maintenance_until,
      maintenanceBy: r.maintenance_by,
      ...sellingFacts.get(r.id),
    },
  }))

  return buildScope(shops, {
    live,
    now,
    checkout,
    forceLive: opts.forceLive,
    alsoVisible: opts.alsoVisible,
  })
}

/** The scope of this request: one load however many queries ask for it. */
export const getShopScope: () => Promise<ShopScope> = cache(() => loadShopScope())

// ── Filters ──────────────────────────────────────────────────────────────────
// Each is an addition: callers put it beside the `where` they already have with AND.
// `shopId: null` is in the OR exactly when a product with no shop gets that answer.
// Each also leaves out a product the admin has blocked (NOT_BLOCKED), a house product included.
// A product waiting for review, or refused by it (products.review_state), leaves with it.

/** Not blocked by the admin. Already inside every storefront filter below; staff filters leave it out. */
export const NOT_BLOCKED: Prisma.ProductWhereInput = { blockedAt: null, reviewState: null }

function shopIn(ids: string[], noShop: boolean): Prisma.ProductWhereInput[] {
  const or: Prisma.ProductWhereInput[] = [{ shopId: { in: ids } }]
  if (noShop) or.push({ shopId: null })
  return or
}

/** A browsing list: active, and its shop open. */
export function listWhere(scope: ShopScope): Prisma.ProductWhereInput {
  return { ...NOT_BLOCKED, isActive: true, OR: shopIn(scope.listShopIds, scope.noShop.listable) }
}

/**
 * The shop part of listWhere alone, for a query that keeps its own answer about inactive
 * products (bundle components: an inactive part is named and out of stock, as before).
 * The Prisma twin of listSql.
 */
export function listShopWhere(scope: ShopScope): Prisma.ProductWhereInput {
  return { ...NOT_BLOCKED, OR: shopIn(scope.listShopIds, scope.noShop.listable) }
}

/** Things already held (wishlist, lookups by several ids, a shop's own page): active, shop open or closed. */
export function visibleWhere(scope: ShopScope): Prisma.ProductWhereInput {
  return { ...NOT_BLOCKED, isActive: true, OR: shopIn(scope.pageShopIds, scope.noShop.visible) }
}

/** One product by id or slug: its shop is visible. Says nothing about active; see canOpen. */
export function pageWhere(scope: ShopScope): Prisma.ProductWhereInput {
  return { ...NOT_BLOCKED, OR: shopIn(scope.pageShopIds, scope.noShop.visible) }
}

/** What may be ordered (the feed): active, and its shop a platform shop that is open. */
export function orderableWhere(scope: ShopScope): Prisma.ProductWhereInput {
  return { ...NOT_BLOCKED, isActive: true, OR: shopIn(scope.orderShopIds, scope.noShop.orderable) }
}

/**
 * "Featured": flagged by a shop's catalog run, or picked by the admin. One filter, so a list
 * of featured products and the `isFeatured` the API reports for a product cannot disagree.
 * Callers put it in their `AND`.
 */
export const FEATURED_WHERE: Prisma.ProductWhereInput = { OR: [{ isFeatured: true }, { featuredByAdmin: true }] }

/** No shop, or a platform shop: what staff tools may write. Says nothing about active. */
export function platformProductWhere(scope: ShopScope): Prisma.ProductWhereInput {
  return { OR: shopIn(scope.platformShopIds, true) }
}

function shopSql(ids: string[], noShop: boolean, alias?: string): Prisma.Sql {
  if (alias !== undefined && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) throw new Error(`Bad table alias: ${alias}`)
  const column = Prisma.raw(alias ? `${alias}.shop_id` : 'shop_id')
  if (ids.length === 0) return noShop ? Prisma.sql`(${column} IS NULL)` : Prisma.sql`(FALSE)`
  return noShop
    ? Prisma.sql`(${column} IN (${Prisma.join(ids)}) OR ${column} IS NULL)`
    : Prisma.sql`(${column} IN (${Prisma.join(ids)}))`
}

/** The raw twin of NOT_BLOCKED, in brackets. Only products has the column. */
export function notBlockedSql(alias?: string): Prisma.Sql {
  if (alias !== undefined && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) throw new Error(`Bad table alias: ${alias}`)
  // Not waiting for review either: the same two conditions as NOT_BLOCKED.
  return Prisma.sql`(${Prisma.raw(alias ? `${alias}.blocked_at` : 'blocked_at')} IS NULL AND ${Prisma.raw(alias ? `${alias}.review_state` : 'review_state')} IS NULL)`
}

/**
 * The raw twin of listWhere's shop part and NOT_BLOCKED, in brackets, for
 * `AND ${listSql(scope, 'p')}` on a products table. It does not test is_active: the
 * statement keeps its own.
 */
export function listSql(scope: ShopScope, alias?: string): Prisma.Sql {
  return Prisma.sql`(${shopSql(scope.listShopIds, scope.noShop.listable, alias)} AND ${notBlockedSql(alias)})`
}

/** The raw twin of visibleWhere's shop part and NOT_BLOCKED, on a products table. */
export function visibleSql(scope: ShopScope, alias?: string): Prisma.Sql {
  return Prisma.sql`(${shopSql(scope.pageShopIds, scope.noShop.visible, alias)} AND ${notBlockedSql(alias)})`
}

/** The raw twin of platformProductWhere: no shop, or a platform shop. */
export function platformSql(scope: ShopScope, alias?: string): Prisma.Sql {
  return shopSql(scope.platformShopIds, true, alias)
}

/** The raw twin of "the house shop's, or no shop's": what the website's own Daraz tools read. */
export function houseSql(scope: ShopScope, alias?: string): Prisma.Sql {
  return shopSql(scope.houseShopId ? [scope.houseShopId] : [], true, alias)
}

/**
 * The name a sentence about a blocked product uses: its shop's, or the house shop's for a
 * product with no shop. Read only on the refusal path, so an ordinary order pays nothing.
 */
export async function shopNameFor(scope: ShopScope, shopId: string | null): Promise<string | null> {
  const id = shopId ?? scope.houseShopId
  if (!id) return null
  const shop = await prisma.shop.findUnique({ where: { id }, select: { name: true } }).catch(() => null)
  return shop?.name ?? null
}

// ── One product ──────────────────────────────────────────────────────────────

/**
 * Whether this request may be answered about one product, by id or slug: canOpen, or the
 * caller is staff. The login is read only when the product would otherwise be refused, so
 * an ordinary request for a visible product reads no cookie. A route handler that already
 * holds the scope passes it: React's cache() does not memoise there, so each getShopScope()
 * would be a fresh load.
 */
export async function callerCanOpen(product: { shopId: string | null; isActive: boolean; blockedAt: Date | null; reviewState: string | null }, scope?: ShopScope): Promise<boolean> {
  if (canOpen(scope ?? await getShopScope(), product)) return true
  return hasRole((await getCurrentUser().catch(() => null))?.role, 'STAFF')
}
