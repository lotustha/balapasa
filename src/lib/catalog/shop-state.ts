// A shop's public state, the per-request scope built from it, the daily limit and the
// admin's catalog patch. Pure and import-free: everything here is decided from values
// passed in, so node --test can run it and the legacy mode is tested like the rest.

export const LIVE_KEY = 'VENDOR_LISTINGS_LIVE'
/** The second switch (piece 4): selling shops take orders. Dead while listings are not live. */
export const CHECKOUT_KEY = 'VENDOR_CHECKOUT_LIVE'

/** The platform vendor's shop that owns the website's own catalog (and every product with no shop). */
const HOUSE_SHOP_SLUG = 'trendwave'

export type ShopTier = 'NEW' | 'RISING' | 'TRUSTED' | 'TOP'
export const TIER_LIMITS: Record<ShopTier, number | null> = { NEW: 10, RISING: 30, TRUSTED: 100, TOP: null }
export const TIER_LABELS: Record<ShopTier, string> = {
  NEW: 'New seller', RISING: 'Rising seller', TRUSTED: 'Trusted seller', TOP: 'Top seller',
}

export type ShopState = 'open' | 'closed' | 'hidden'
export type ClosedReason = 'limit' | 'paused' | 'stale' | 'busy'
export type OrderBlock = 'hidden' | 'not-open' | 'closed'

/** A vendor shop whose last good catalog copy is older than this is closed as `stale`. */
export const STALE_AFTER_DAYS = 3
/** A selling shop's copy goes stale sooner, while checkout is live: the shop answers for what it sells. */
export const SELLING_STALE_HOURS = 36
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
  /** The shop or its seller is banned by the admin (shops.banned_at or vendors.banned_at). Missing is not banned. */
  banned?: boolean
  // Piece 4. Loaded only for a vendor shop and only while checkout is live; missing is false.
  /** The owner pressed "Start selling" (shops.selling_since is set). */
  selling?: boolean
  /** The vendor's available credit is not above the floor (no account is short). */
  creditShort?: boolean
  /** The shop's unaccepted orders have reached its daily limit. */
  backlogFull?: boolean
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

/** A seller's shop that takes orders: checkout is live and its owner started selling. Never a platform shop. */
function isSelling(shop: ShopFacts, checkout: boolean | undefined): boolean {
  return checkout === true && !shop.isPlatform && shop.selling === true
}

/**
 * Never for a platform shop. Otherwise: no good copy yet, or one older than STALE_AFTER_DAYS;
 * for a selling shop while checkout is live, older than SELLING_STALE_HOURS.
 */
export function isStale(shop: ShopFacts, now: Date, checkout?: boolean): boolean {
  if (shop.isPlatform) return false
  if (!shop.catalogSyncedAt) return true
  const limit = isSelling(shop, checkout) ? SELLING_STALE_HOURS * 3_600_000 : STALE_AFTER_DAYS * DAY_MS
  return now.getTime() - shop.catalogSyncedAt.getTime() > limit
}

/**
 * Why a selling shop is closed as `busy`, for the vendor panel and the admin only: the
 * public never learns which. Credit comes first. Null for any shop that is not selling.
 */
export function whySelling(facts: ShopFacts): 'credit' | 'backlog' | null {
  if (facts.isPlatform || facts.selling !== true) return null
  if (facts.creditShort === true) return 'credit'
  if (facts.backlogFull === true) return 'backlog'
  return null
}

/**
 * The one rule for a shop's public state. `closed` is returned only while listings are
 * live: the platform's own shop is not closed by its limit before other sellers are
 * visible, and every other shop is hidden until then. `checkout` adds the selling cases
 * (the 36 hours, `busy`); without it every answer is piece 3's.
 */
export function shopState(shop: ShopFacts, live: boolean, now: Date, checkout?: boolean): { state: ShopState; reason: ClosedReason | null } {
  if (shop.banned) return { state: 'hidden', reason: null }
  if (shop.status === 'ARCHIVED' || shop.vendorStatus !== 'ACTIVE' || !shop.listed || (!shop.isPlatform && !live)) {
    return { state: 'hidden', reason: null }
  }
  if (shop.isPlatform && !live) return { state: 'open', reason: null }
  if (isOverLimit(shop.dailyOrderLimit, shop.ordersToday)) return { state: 'closed', reason: 'limit' }
  if (shop.status === 'PAUSED' && !shop.isPlatform) return { state: 'closed', reason: 'paused' }
  if (isStale(shop, now, checkout)) return { state: 'closed', reason: 'stale' }
  if (isSelling(shop, checkout) && (shop.creditShort === true || shop.backlogFull === true)) return { state: 'closed', reason: 'busy' }
  return { state: 'open', reason: null }
}

/**
 * Why a product of this shop may not be ordered, or null when it may. A seller's shop may be
 * ordered from only while checkout is live and it is selling; until then it is `not-open`.
 */
export function orderBlock(shop: ShopFacts, live: boolean, now: Date, checkout?: boolean): OrderBlock | null {
  const { state } = shopState(shop, live, now, checkout)
  if (state === 'hidden') return 'hidden'
  if (!shop.isPlatform && !isSelling(shop, checkout)) return 'not-open'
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

/** Whether an order goes on a shop's online day: a real order placed online. Till (POS) sales never do. */
export function countsOnShopDay(o: { status: string; paymentStatus: string; source?: string | null }): boolean {
  if (o.source === 'POS') return false
  return orderIsReal(o)
}

/**
 * The key that stops one buyer filling a shop's day: the account, or else the phone's last ten
 * digits, so '+977 98…', '0097798…' and '98-…' are one buyer.
 */
export function buyerKeyOf(userId: string | null | undefined, phone: string | null | undefined): string | null {
  if (userId) return userId
  const digits = (phone ?? '').replace(/\D/g, '')
  if (!digits) return null
  return `phone:${digits.slice(-10)}`
}

/**
 * Whether an order that has no row yet may be put on today's count: only one placed today
 * or yesterday (Nepal days). An order placed at night and confirmed the next morning counts
 * on the morning it became real. An older order became real on a day that is over (it is
 * from before the counter existed, or its row was never written), and touching it now, for
 * example marking last week's orders delivered, must not fill today.
 */
export function placedRecently(placedAt: Date, now: Date): boolean {
  return nepalDay(placedAt) >= nepalDay(new Date(now.getTime() - DAY_MS))
}

/**
 * After a counted order of a buyer is released: which of that buyer's remaining orders for
 * the shop and day now count. `rows` are the remaining ones, oldest first; the oldest
 * uncounted ones take the free places, so the buyer counts up to BUYER_DAILY_CAP times again.
 */
export function ordersToPromote(rows: { orderId: string; counted: boolean }[], cap: number = BUYER_DAILY_CAP): string[] {
  const free = cap - rows.filter(r => r.counted).length
  return free > 0 ? rows.filter(r => !r.counted).slice(0, free).map(r => r.orderId) : []
}

/** The shops an order has a row for and no longer holds anything of: its items were changed. */
export function shopsToRelease(recorded: string[], current: string[]): string[] {
  return recorded.filter(id => !current.includes(id))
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
    const confirmed = typedNameMatches(body.confirm, shop.name)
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

/**
 * A tier or a daily limit set by hand pins the shop: the daily score job (piece 4) then leaves
 * both alone until the admin unpins it. Listing, copying and featuring do not pin.
 */
export function withTierPin(patch: ShopCatalogPatch): ShopCatalogPatch & { tierPinned?: true } {
  return 'tier' in patch || 'dailyOrderLimit' in patch ? { ...patch, tierPinned: true } : patch
}

/** Whether what was typed is the shop's name: case and outer spaces do not matter, and nothing never matches. */
export function typedNameMatches(typed: unknown, name: string): boolean {
  const t = typeof typed === 'string' ? typed.trim().toLowerCase() : ''
  return t !== '' && t === name.trim().toLowerCase()
}

/**
 * The shops whose first public moment is now: not hidden, and never stamped before. A stamp
 * is written once, so unlisting and relisting, or the switch going off and on, never move it.
 */
export function publicSinceStamps(
  shops: { id: string; publicSince: Date | null; facts: ShopFacts }[],
  live: boolean,
  now: Date,
): string[] {
  return shops
    .filter(s => s.publicSince === null && nextPublicSince(null, shopState(s.facts, live, now).state, now) !== null)
    .map(s => s.id)
}

/**
 * Why the catalog of this shop may not be deleted by the admin, or null when it may: only a
 * removed shop of an outside seller, and only with the shop's name typed.
 */
/** A copy of blacklist.ts's sentence (pure modules keep their own copies; an agreement test holds them equal). */
export const LIFT_BAN_FIRST = 'Lift the ban first.'

export function catalogDeleteRefusal(
  shop: { status: string; isPlatform: boolean; name: string; banned?: boolean },
  confirm: unknown,
): string | null {
  if (shop.isPlatform) return 'The catalog of your own shops cannot be deleted here'
  // A banned shop keeps its skus: deleting its products would free them for another shop.
  if (shop.banned) return LIFT_BAN_FIRST
  if (shop.status !== 'ARCHIVED') return 'Only the catalog of a removed shop can be deleted'
  if (!typedNameMatches(confirm, shop.name)) return "Type the shop's name to confirm"
  return null
}

const SHRINK_COMMAND = /node scripts\/daraz\/catalog-sync\.mjs --shop [a-z0-9][a-z0-9-]* --accept-shrink(?![\w-])/

/**
 * The one command a failure note may offer to copy: the catalog job's own "accept the
 * smaller catalog once" line with a plain slug. Anything else in a note stays text.
 */
export function shrinkCommand(note: string | null | undefined): string | null {
  return note ? (SHRINK_COMMAND.exec(note)?.[0] ?? null) : null
}

/** What the admin typed in the daily limit field: empty is no limit, otherwise a whole number from 1. */
export function readLimitField(typed: string): { limit: number | null } | { error: string } {
  const text = typed.trim()
  if (text === '') return { limit: null }
  if (!/^[1-9][0-9]{0,6}$/.test(text)) return { error: LIMIT_ERROR }
  return { limit: Number(text) }
}

/** The live switch has two values and no others. */
export function isLiveValue(value: unknown): value is 'true' | 'false' {
  return value === 'true' || value === 'false'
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
  /** Platform shops that are open. Never a seller's, whatever the switches: the feed and the staff tools read it. */
  orderShopIds: string[]
  platformShopIds: string[]
  /** The second switch, and always false in legacy mode or while listings are not live. */
  checkout: boolean
  /** Visible sellers' shops that are selling, open or closed; empty while checkout is not live. */
  sellingShopIds: string[]
  /** Those of sellingShopIds that are open: a seller order may be placed with them. */
  vendorOrderShopIds: string[]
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
  opts: { live: boolean; now: Date; checkout?: boolean; forceLive?: boolean; alsoVisible?: string[] },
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
      checkout: false,
      sellingShopIds: [],
      vendorOrderShopIds: [],
      noShop: { visible: true, listable: true, orderable: true },
      closed: {},
      facts,
    }
  }

  const marketplace = opts.live || opts.forceLive === true
  const checkout = opts.checkout === true && marketplace
  const pageShopIds: string[] = []
  const listShopIds: string[] = []
  const orderShopIds: string[] = []
  const sellingShopIds: string[] = []
  const vendorOrderShopIds: string[] = []
  const closed: Record<string, ClosedReason> = {}
  let houseState: ShopState = 'hidden'

  for (const s of shops) {
    const { state, reason } = shopState(s.facts, marketplace, opts.now, checkout)
    if (s.id === house.id) houseState = state
    if (state === 'hidden') continue
    pageShopIds.push(s.id)
    const selling = isSelling(s.facts, checkout)
    if (selling) sellingShopIds.push(s.id)
    if (state === 'closed') {
      if (reason) closed[s.id] = reason
      continue
    }
    listShopIds.push(s.id)
    if (s.facts.isPlatform) orderShopIds.push(s.id)
    else if (selling) vendorOrderShopIds.push(s.id)
  }

  // The admin preview may open one shop that is not public yet. It is added to the visible
  // list only: it enters no browsing list and nothing of it can be ordered. A removed shop
  // is never one of them, nor is a banned shop (the admin opens it from the vendor's page).
  for (const id of opts.alsoVisible ?? []) {
    if (facts[id] && facts[id].status !== 'ARCHIVED' && !facts[id].banned && !pageShopIds.includes(id)) pageShopIds.push(id)
  }

  return {
    legacy: false,
    marketplace,
    houseShopId: house.id,
    pageShopIds,
    listShopIds,
    orderShopIds,
    platformShopIds,
    checkout,
    sellingShopIds,
    vendorOrderShopIds,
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
  if (!scope.platformShopIds.includes(shopId)) {
    // A seller's shop: only a selling one, while checkout is live (the list is empty otherwise).
    if (!scope.sellingShopIds.includes(shopId)) return 'not-open'
    return scope.closed[shopId] ? 'closed' : null
  }
  if (!scope.orderShopIds.includes(shopId)) return 'closed'
  return null
}

/**
 * What the public may know about a shop's ordering: null for a shop that is not visible;
 * otherwise whether it takes orders and, when it does not, why. A closed shop gives its
 * closed reason, a seller's shop too; an open shop of an outside seller gives `not-open`.
 * It agrees with blockFor on "may be ordered" by construction.
 */
export function shopTaking(
  scope: ShopScope,
  shopId: string,
): { takingOrders: boolean; reason: ClosedReason | 'not-open' | null } | null {
  if (!scope.pageShopIds.includes(shopId)) return null
  const closed = scope.closed[shopId]
  if (closed) return { takingOrders: false, reason: closed }
  if (blockFor(scope, shopId) === null) return { takingOrders: true, reason: null }
  return { takingOrders: false, reason: 'not-open' }
}

/**
 * Whether one product's page or lookup may answer. A product blocked by the admin never
 * opens, a house product included. Otherwise its shop must be visible; a product of a shop
 * that is not the platform's must also be active. A platform product opens whether active
 * or not, as it does today. `blockedAt` missing at run time is read as not blocked.
 */
export function canOpen(scope: ShopScope, product: { shopId: string | null; isActive: boolean; blockedAt: Date | null }): boolean {
  if (product.blockedAt) return false
  if (product.shopId === null) return scope.noShop.visible
  if (!scope.pageShopIds.includes(product.shopId)) return false
  if (!scope.platformShopIds.includes(product.shopId)) return product.isActive
  return true
}

// ── The order gate, in words ─────────────────────────────────────────────────
// What a block means to each door. The sentences are here once so the order route,
// cart-flags, the web cart and the staff routes cannot drift apart.

export const ITEM_UNAVAILABLE = 'An item in your cart is no longer available. Please remove it and try again.'
export const ORDERING_NOT_OPEN = 'Ordering from this shop has not opened yet.'
export const SELLER_PRODUCT_READ_ONLY = "This product is copied from the seller's Daraz shop and cannot be edited here"
export const SELLER_PRODUCT_NOT_SOLD_HERE = "That product belongs to a seller's shop and cannot be sold from here"
export const NOT_HOUSE_DARAZ = "Only products of the website's own Daraz shop can be updated on Daraz"

const shopLabel = (name: string | null | undefined) => (name && name.trim() ? name.trim() : 'This shop')

/** A product with no shop, or of a platform shop: what staff tools may write and sell. */
export function isPlatformProduct(scope: ShopScope, shopId: string | null): boolean {
  return shopId === null || scope.platformShopIds.includes(shopId)
}

/** A product with no shop, or of the house shop: what the website's own Daraz tools act on. */
export function isHouseProduct(scope: ShopScope, shopId: string | null): boolean {
  return shopId === null || (scope.houseShopId !== null && shopId === scope.houseShopId)
}

/** The 409 message of an order that names a blocked product; null when it may be ordered. */
export function orderRefusal(block: OrderBlock | null, shopName: string | null | undefined): string | null {
  if (block === null) return null
  if (block === 'closed') return `${shopLabel(shopName)} is not taking orders right now. Please remove its items and try again.`
  return ITEM_UNAVAILABLE
}

/**
 * The two keys cart-flags adds for a product that is visible and cannot be ordered. A hidden
 * product gets none: the caller reports it like an id that does not exist.
 */
export function cartFlagBlock(
  block: OrderBlock | null,
  shopName: string | null | undefined,
  closedReason?: ClosedReason,
): { reason: 'not-open' | 'closed' | 'busy'; shopName: string } | null {
  if (block !== 'closed' && block !== 'not-open') return null
  // A busy shop (only while checkout is live) has no "tomorrow": it gets its own reason.
  const reason = block === 'closed' && closedReason === 'busy' ? 'busy' : block
  return { reason, shopName: shopName && shopName.trim() ? shopName.trim() : '' }
}

/**
 * What the web cart and checkout say for a cart-flags entry that carries a reason. Null
 * when it carries none: the two existing texts stay as they are.
 */
export function cartNotice(v: { reason?: unknown; shopName?: unknown } | null | undefined): string | null {
  if (!v) return null
  if (v.reason === 'closed') {
    const name = typeof v.shopName === 'string' ? v.shopName : null
    return `${shopLabel(name)} is not taking orders today. Keep it in your cart for tomorrow, or remove it to check out the rest.`
  }
  if (v.reason === 'busy') {
    const name = typeof v.shopName === 'string' ? v.shopName : null
    return `${shopLabel(name)} is not taking orders right now. Remove its items to check out the rest, or try again later.`
  }
  if (v.reason === 'not-open') return ORDERING_NOT_OPEN
  return null
}

/**
 * What the cached product page may bake in. Only "a seller's product" does not vary by
 * viewer or hour; a shop closed for the day is never written into shared HTML.
 */
export function orderingFor(block: OrderBlock | null): 'open' | 'not-open' {
  return block === 'not-open' ? 'not-open' : 'open'
}

/**
 * A staff edit of a product copied from a seller's Daraz shop: only `featuredByAdmin`, and
 * only from an admin. Anything else in the body refuses the whole request.
 */
export function sellerProductPatch(
  body: unknown,
  isAdmin: boolean,
): { data: { featuredByAdmin: boolean } } | { status: number; error: string } {
  const keys = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body as object) : []
  if (keys.length !== 1 || keys[0] !== 'featuredByAdmin') return { status: 409, error: SELLER_PRODUCT_READ_ONLY }
  const value = (body as { featuredByAdmin: unknown }).featuredByAdmin
  if (typeof value !== 'boolean') return { status: 400, error: 'featuredByAdmin must be true or false' }
  if (!isAdmin) return { status: 403, error: 'Only an admin can feature a product' }
  return { data: { featuredByAdmin: value } }
}
