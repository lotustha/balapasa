// What a customer reads about a shop on a card and on a product page: the words of the
// "not taking orders" notice, the facts of the "Sold by" box, and where their links go.
// Import-free, so the wording is tested with plain values (shop-face.test.mjs).

// ── The closed notice ────────────────────────────────────────────────────────

/** Why the buy buttons are not there. `preview` is the admin's preview, which never sells. */
export type NotTakingReason = 'limit' | 'paused' | 'stale' | 'busy' | 'not-open' | 'preview'

export const NOT_TAKING_TITLE = 'Not taking orders right now'
/** The tag on a saved product whose shop is closed (the wishlist). */
export const NOT_TAKING_TAG = 'Not taking orders right now'

const shopLabel = (name: string | null | undefined) => (name && name.trim() ? name.trim() : 'This shop')

/** The notice's second line. */
export function notTakingLine(reason: NotTakingReason, shopName: string | null | undefined): string {
  switch (reason) {
    case 'limit':   return `${shopLabel(shopName)} has reached today's order limit. It opens again tomorrow.`
    case 'paused':  return 'This shop is taking a break.'
    case 'stale':   return "This shop's listings are being updated."
    // Never "out of credit" or "too many orders": the public is not told which.
    case 'busy':    return `${shopLabel(shopName)} is not taking orders right now.`
    case 'preview': return 'Ordering is switched off in preview.'
    default:        return 'Ordering from this shop has not opened yet.'
  }
}

/** What GET /api/shops/<slug>/state says, as this page reads it. */
export interface ShopLive {
  takingOrders: boolean
  reason: Exclude<NotTakingReason, 'preview'> | null
  followers: number
  /** null: signed out. */
  following: boolean | null
  /** Piece 4: only for a selling shop while checkout is live. Who answers for the items, and where it delivers. */
  sells?: { returnsLine: string; deliversLine: string }
}

const KNOWN_REASONS = ['limit', 'paused', 'stale', 'busy', 'not-open'] as const

/** The state route's answer, or null for anything that is not one (an error body, a 404). */
export function readShopLive(raw: unknown): ShopLive | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const v = raw as Record<string, unknown>
  if (typeof v.takingOrders !== 'boolean') return null
  const known = KNOWN_REASONS.find(r => r === v.reason) ?? null
  return {
    takingOrders: v.takingOrders,
    // Closed for a reason this page has no words for: the plain line, never an empty notice.
    reason: v.takingOrders ? null : (known ?? 'not-open'),
    followers: Number(v.followers) || 0,
    following: typeof v.following === 'boolean' ? v.following : null,
    ...readSells(v.sells),
  }
}

function readSells(raw: unknown): { sells?: { returnsLine: string; deliversLine: string } } {
  if (!raw || typeof raw !== 'object') return {}
  const s = raw as Record<string, unknown>
  return typeof s.returnsLine === 'string' && typeof s.deliversLine === 'string'
    ? { sells: { returnsLine: s.returnsLine, deliversLine: s.deliversLine } }
    : {}
}

/**
 * Whether the notice stands where the buy buttons would be, and why. `baked` is the one fact
 * the cached page may carry (a seller's product cannot be ordered yet); once the state route
 * has answered, its answer alone decides.
 */
export function notTakingReason(v: { live: ShopLive | null; baked: 'open' | 'not-open'; preview: boolean }): NotTakingReason | null {
  if (v.preview) return 'preview'
  if (v.live) return v.live.takingOrders ? null : (v.live.reason ?? 'not-open')
  return v.baked === 'not-open' ? 'not-open' : null
}

// ── The Sold by box ──────────────────────────────────────────────────────────

/** A shop as the product page's "Sold by" box is given it. */
export interface SoldByShop {
  name: string
  slug: string
  logo: string | null
  /** The shop's chosen colour name, or null (shopAccentHex then derives one from the slug). */
  accent: string | null
  productCount: number
  ratingAvg: number
  ratingCount: number
  /** The first day customers could see the shop, as ISO text; null when never stamped. */
  joined: string | null
}

/** Picks the box's fields from a public shop row, one by one: nothing else of the row travels. */
export function soldByShop(row: {
  name: string; slug: string; logo: string | null; accent: string | null
  productCount: number; ratingAvg: number; ratingCount: number; publicSince: Date | null
} | null | undefined): SoldByShop | null {
  if (!row) return null
  return {
    name: row.name, slug: row.slug, logo: row.logo, accent: row.accent,
    productCount: row.productCount, ratingAvg: row.ratingAvg, ratingCount: row.ratingCount,
    joined: row.publicSince ? row.publicSince.toISOString() : null,
  }
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000

/** "Joined March 2026": the month of the shop's first public day, by the calendar in Nepal. */
export function joinedText(iso: string | null | undefined): string | null {
  if (!iso) return null
  const at = new Date(iso).getTime()
  if (!Number.isFinite(at)) return null
  const local = new Date(at + NEPAL_OFFSET_MS)
  return `Joined ${MONTHS[local.getUTCMonth()]} ${local.getUTCFullYear()}`
}

const grouped = (n: number) => String(Math.max(0, Math.floor(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** "1,240 followers", "1 product". */
export function countText(n: number, noun: string): string {
  const count = Math.max(0, Math.floor(Number(n) || 0))
  return `${grouped(count)} ${noun}${count === 1 ? '' : 's'}`
}

/** "4.6 (312 reviews)", or "No reviews yet" for a shop nobody has reviewed. */
export function ratingText(avg: number | null | undefined, count: number | null | undefined): string {
  const n = Math.max(0, Math.floor(Number(count) || 0))
  if (n === 0 || typeof avg !== 'number' || !Number.isFinite(avg)) return 'No reviews yet'
  return `${avg.toFixed(1)} (${countText(n, 'review')})`
}

// ── Links and structured data ────────────────────────────────────────────────

/** A product's page; inside the admin preview when a base is given. */
export function productHref(linkBase: string | null | undefined, slug: string): string {
  return `${linkBase ?? ''}/products/${slug}`
}

/** A shop's store page; inside the admin preview when a base is given. */
export function storeHref(linkBase: string | null | undefined, slug: string): string {
  return `${linkBase ?? ''}/shop/${slug}`
}

/** The seller of the page's structured data: the shop when the marketplace shows one, else the store. */
export function shopSeller(
  shop: { name: string; slug: string } | null | undefined,
  storeUrl: string,
  storeName: string,
): { '@type': 'Organization'; name: string; url: string } {
  if (!shop) return { '@type': 'Organization', name: storeName, url: storeUrl }
  return { '@type': 'Organization', name: shop.name, url: `${storeUrl}/shop/${shop.slug}` }
}
