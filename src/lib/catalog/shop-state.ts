// A shop's public state, the per-request scope built from it, the daily limit and the
// admin's catalog patch. Pure and import-free: everything here is decided from values
// passed in, so node --test can run it and the legacy mode is tested like the rest.

export const LIVE_KEY = 'VENDOR_LISTINGS_LIVE'

/** The platform vendor's shop that owns the website's own catalog (and every product with no shop). */
const HOUSE_SHOP_SLUG = 'trendwave'

export type ShopTier = 'NEW' | 'RISING' | 'TRUSTED' | 'TOP'
export const TIER_LIMITS: Record<ShopTier, number | null> = { NEW: 10, RISING: 30, TRUSTED: 100, TOP: null }
export const TIER_LABELS: Record<ShopTier, string> = {
  NEW: 'New seller', RISING: 'Rising seller', TRUSTED: 'Trusted seller', TOP: 'Top seller',
}

export type ShopState = 'open' | 'closed' | 'hidden'
export type ClosedReason = 'limit' | 'paused' | 'stale'
export type OrderBlock = 'hidden' | 'not-open' | 'closed'

/** A vendor shop whose last good catalog copy is older than this is closed as `stale`. */
export const STALE_AFTER_DAYS = 3
/** One buyer counts at most this many times per shop per day. */
export const BUYER_DAILY_CAP = 2

export interface ShopFacts {
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED'
  listed: boolean
  vendorStatus: 'PENDING' | 'ACTIVE' | 'REJECTED' | 'SUSPENDED'
  isPlatform: boolean
  dailyOrderLimit: number | null
  ordersToday: number
  /** The last good copy. */
  catalogSyncedAt: Date | null
}

const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000
const DAY_MS = 86_400_000

/** The calendar day in Nepal (UTC+5:45) as 'YYYY-MM-DD'. A shop's daily limit resets at its midnight. */
export function nepalDay(at: Date): string {
  return new Date(at.getTime() + NEPAL_OFFSET_MS).toISOString().slice(0, 10)
}

/** A shop is over its limit when it has one and today's count is at or above it. */
export function isOverLimit(limit: number | null, ordersToday: number): boolean {
  return limit !== null && ordersToday >= limit
}

/** Never for a platform shop. Otherwise: no good copy yet, or one older than STALE_AFTER_DAYS. */
export function isStale(shop: ShopFacts, now: Date): boolean {
  if (shop.isPlatform) return false
  if (!shop.catalogSyncedAt) return true
  return now.getTime() - shop.catalogSyncedAt.getTime() > STALE_AFTER_DAYS * DAY_MS
}

/**
 * The one rule for a shop's public state. `closed` is returned only while listings are
 * live: the platform's own shop is not closed by its limit before other sellers are
 * visible, and every other shop is hidden until then.
 */
export function shopState(shop: ShopFacts, live: boolean, now: Date): { state: ShopState; reason: ClosedReason | null } {
  if (shop.status === 'ARCHIVED' || shop.vendorStatus !== 'ACTIVE' || !shop.listed || (!shop.isPlatform && !live)) {
    return { state: 'hidden', reason: null }
  }
  if (shop.isPlatform && !live) return { state: 'open', reason: null }
  if (isOverLimit(shop.dailyOrderLimit, shop.ordersToday)) return { state: 'closed', reason: 'limit' }
  if (shop.status === 'PAUSED' && !shop.isPlatform) return { state: 'closed', reason: 'paused' }
  if (isStale(shop, now)) return { state: 'closed', reason: 'stale' }
  return { state: 'open', reason: null }
}

/** Why a product of this shop may not be ordered, or null when it may. Piece 4 changes this one rule. */
export function orderBlock(shop: ShopFacts, live: boolean, now: Date): OrderBlock | null {
  const { state } = shopState(shop, live, now)
  if (state === 'hidden') return 'hidden'
  if (!shop.isPlatform) return 'not-open'
  if (state === 'closed') return 'closed'
  return null
}

/** The first moment a shop was not hidden. Set once: unlisting and relisting never moves it. */
export function nextPublicSince(current: Date | null, state: ShopState, now: Date): Date | null {
  if (current) return current
  return state !== 'hidden' ? now : null
}

const REAL_STATUSES = new Set(['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED'])

/** Whether an order counts towards a shop's day: paid, or confirmed or later; never when cancelled. */
export function orderIsReal(o: { status: string; paymentStatus: string }): boolean {
  if (o.status === 'CANCELLED') return false
  return o.paymentStatus === 'PAID' || REAL_STATUSES.has(o.status)
}

// ── The admin's catalog patch ─────────────────────────────────────────────────

export interface ShopCatalogPatch {
  listed?: boolean
  catalogSync?: boolean
  tier?: ShopTier
  dailyOrderLimit?: number | null
  featured?: boolean
}

const SWITCHES = ['listed', 'catalogSync', 'featured'] as const
const SWITCH_NAMES: Record<(typeof SWITCHES)[number], string> = {
  listed: 'Listed', catalogSync: 'Catalog copying', featured: 'Featured',
}
const LIMIT_ERROR = 'The daily limit must be a whole number of 1 or more, or empty for no limit'

/**
 * Reads what an admin sent for a shop's catalog settings. Unknown keys are ignored, so
 * nothing but these five fields can be written through it. For the platform's own shop,
 * the two changes that can take the store off the site answer `confirm` until the shop's
 * name is sent back.
 */
export function parseShopCatalogPatch(
  raw: unknown,
  shop: { isPlatform: boolean; name: string; listed: boolean },
): { patch: ShopCatalogPatch } | { error: string } | { confirm: 'unlist' | 'limit'; message: string } {
  const body: Record<string, unknown> = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const sent = (key: string) => Object.hasOwn(body, key) && body[key] !== undefined
  const patch: ShopCatalogPatch = {}

  for (const key of SWITCHES) {
    if (!sent(key)) continue
    const value = body[key]
    if (typeof value !== 'boolean') return { error: `${SWITCH_NAMES[key]} must be on or off` }
    patch[key] = value
  }

  if (sent('tier')) {
    const tier = body.tier
    if (typeof tier !== 'string' || !Object.hasOwn(TIER_LIMITS, tier)) return { error: 'Unknown tier' }
    patch.tier = tier as ShopTier
  }

  if (sent('dailyOrderLimit')) {
    const limit = body.dailyOrderLimit
    if (limit !== null && !(typeof limit === 'number' && Number.isInteger(limit) && limit >= 1)) return { error: LIMIT_ERROR }
    patch.dailyOrderLimit = limit
  } else if (patch.tier && !shop.isPlatform) {
    // A seller's shop takes its tier's limit. The platform's own limit stays whatever it is.
    patch.dailyOrderLimit = TIER_LIMITS[patch.tier]
  }

  if (Object.keys(patch).length === 0) return { error: 'Nothing to change' }

  if (shop.isPlatform) {
    const typed = typeof body.confirm === 'string' ? body.confirm.trim().toLowerCase() : ''
    const confirmed = typed !== '' && typed === shop.name.trim().toLowerCase()
    if (!confirmed && patch.listed === false && shop.listed) {
      return {
        confirm: 'unlist',
        message: 'Your own store will disappear from the site: its products leave every list, their pages stop opening and no order can be placed. Type the shop\'s name to confirm.',
      }
    }
    if (!confirmed && typeof patch.dailyOrderLimit === 'number') {
      return {
        confirm: 'limit',
        message: `With other sellers' listings live, your own store stops taking orders after ${patch.dailyOrderLimit} orders a day and leaves search and the home page until midnight. While listings are not live the limit is not applied to your own shop. Type the shop's name to confirm.`,
      }
    }
  }

  return { patch }
}

// ── The scope ────────────────────────────────────────────────────────────────

export interface ScopeShop { id: string; slug: string; catalogBackfilledAt: Date | null; facts: ShopFacts }

export interface ShopScope {
  /** No house shop, or the house shop is not backfilled: today's single-seller store exactly. */
  legacy: boolean
  /** The setting, and always false in legacy mode. */
  marketplace: boolean
  houseShopId: string | null
  /** Visible: open and closed. */
  pageShopIds: string[]
  /** Open only. */
  listShopIds: string[]
  /** Platform shops that are open. */
  orderShopIds: string[]
  platformShopIds: string[]
  /** What a product with no shop gets: the house shop's answers; all true in legacy mode. */
  noShop: { visible: boolean; listable: boolean; orderable: boolean }
  closed: Record<string, ClosedReason>
  facts: Record<string, ShopFacts>
}

/**
 * Builds the scope every public query filters by. Legacy mode is decided from the rows
 * that were read, never as a fallback for an error: there, `listed`, tier, limit, count
 * and `forceLive` are not consulted at all.
 */
export function buildScope(
  shops: ScopeShop[],
  opts: { live: boolean; now: Date; forceLive?: boolean; alsoVisible?: string[] },
): ShopScope {
  const house = shops.find(s => s.slug === HOUSE_SHOP_SLUG && s.facts.isPlatform) ?? null
  const platformShopIds = shops.filter(s => s.facts.isPlatform).map(s => s.id)
  const facts: Record<string, ShopFacts> = {}
  for (const s of shops) facts[s.id] = s.facts

  if (!house || !house.catalogBackfilledAt) {
    const only = house ? [house.id] : []
    return {
      legacy: true,
      marketplace: false,
      houseShopId: house ? house.id : null,
      pageShopIds: [...only],
      listShopIds: [...only],
      orderShopIds: [...only],
      platformShopIds,
      noShop: { visible: true, listable: true, orderable: true },
      closed: {},
      facts,
    }
  }

  const marketplace = opts.live || opts.forceLive === true
  const pageShopIds: string[] = []
  const listShopIds: string[] = []
  const orderShopIds: string[] = []
  const closed: Record<string, ClosedReason> = {}
  let houseState: ShopState = 'hidden'

  for (const s of shops) {
    const { state, reason } = shopState(s.facts, marketplace, opts.now)
    if (s.id === house.id) houseState = state
    if (state === 'hidden') continue
    pageShopIds.push(s.id)
    if (state === 'closed') {
      if (reason) closed[s.id] = reason
      continue
    }
    listShopIds.push(s.id)
    if (s.facts.isPlatform) orderShopIds.push(s.id)
  }

  // The admin preview may open one shop that is not public yet. It is added to the visible
  // list only: it enters no browsing list and nothing of it can be ordered.
  for (const id of opts.alsoVisible ?? []) {
    if (facts[id] && !pageShopIds.includes(id)) pageShopIds.push(id)
  }

  return {
    legacy: false,
    marketplace,
    houseShopId: house.id,
    pageShopIds,
    listShopIds,
    orderShopIds,
    platformShopIds,
    noShop: { visible: houseState !== 'hidden', listable: houseState === 'open', orderable: houseState === 'open' },
    closed,
    facts,
  }
}

/**
 * Why a product of this shop (or of no shop) may not be ordered. It reads the scope's
 * lists, so it agrees with every filter by construction.
 */
export function blockFor(scope: ShopScope, shopId: string | null): OrderBlock | null {
  if (shopId === null) {
    if (!scope.noShop.visible) return 'hidden'
    if (!scope.noShop.orderable) return 'closed'
    return null
  }
  if (!scope.pageShopIds.includes(shopId)) return 'hidden'
  if (!scope.platformShopIds.includes(shopId)) return 'not-open'
  if (!scope.orderShopIds.includes(shopId)) return 'closed'
  return null
}

/**
 * Whether one product's page or lookup may answer. Its shop must be visible; a product of
 * a shop that is not the platform's must also be active. A platform product opens whether
 * active or not, as it does today.
 */
export function canOpen(scope: ShopScope, product: { shopId: string | null; isActive: boolean }): boolean {
  if (product.shopId === null) return scope.noShop.visible
  if (!scope.pageShopIds.includes(product.shopId)) return false
  if (!scope.platformShopIds.includes(product.shopId)) return product.isActive
  return true
}
