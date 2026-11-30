// The ranking: one stored score per product, and the order of a list. Pure: no imports, no
// database, no clock of its own. The refresh job (rank-refresh-lib.mjs) feeds it rows and writes
// the scores; the lists (src/lib/catalog/listing.ts) use the order and the row rule.
//
// There is no branch for the platform's shop anywhere in this file: every shop's products go
// through the same functions with that shop's own tier, dates and flags.

export const WEIGHTS = { price: 0.30, sales: 0.25, rating: 0.20, standing: 0.25 }
export const STANDING = { NEW: 0.25, RISING: 0.5, TRUSTED: 0.75, TOP: 1 }
/** Fewer products of other shops than this in a group: no price comparison. */
export const MIN_OTHERS = 5
/** A landed price below this share of the others' median is an outlier, not a bargain. */
export const OUTLIER_BELOW = 0.3
export const NEW_SHOP_DAYS = 28
export const NEW_SHOP_LIFT = 15
export const FEATURED_PRODUCT_LIFT = 10
export const FEATURED_SHOP_LIFT = 5
/** Not stored: added for the signed-in viewer's followed shops, in search results only. */
export const FOLLOW_LIFT = 8
export const PER_SHOP_IN_ROW = 3

const DAY_MS = 86_400_000
const time = d => (d == null ? null : d instanceof Date ? d.getTime() : new Date(d).getTime())
const clamp = (n, low, high) => Math.min(high, Math.max(low, n))

/** What a customer pays for the product itself: the sale price while the sale is live and lower (the rule of src/lib/sale-status.ts). */
export function paidPrice(p, now) {
  if (p.salePrice == null || p.salePrice >= p.price) return p.price
  const at = time(now)
  const ends = time(p.salePriceExpiresAt)
  const starts = time(p.salePriceStartsAt)
  if (ends != null && ends <= at) return p.price
  if (starts != null && starts > at) return p.price
  return p.salePrice
}

/**
 * The price that is scored. The stored product price is its cheapest SKU, so one Rs 10 variant
 * on a Rs 1,500 listing would buy the whole price score: the median over the variants a customer
 * can pick is used instead, and with an even number of them the upper of the two middle prices,
 * never their average: a bait beside one real SKU would otherwise halve the scored price.
 * A variant with no price of its own counts at the product's paid price.
 */
export function shownPrice(p, now) {
  const paid = paidPrice(p, now)
  const tracked = p.trackInventory !== false
  const pickable = (p.variants ?? []).filter(v => v.isActive !== false && (!tracked || v.stock > 0))
  if (pickable.length === 0) return paid
  const prices = pickable.map(v => v.price ?? paid).sort((a, b) => a - b)
  return prices[prices.length >> 1]
}

/**
 * The shown price with delivery: free from the store's threshold up, the standard charge below it.
 * The product's own "free delivery" flag is not read: only the admin can set it, on the
 * platform's products, so it would be an input no outside seller can have.
 */
export function landedPrice(p, { now, standardFee, freeOver }) {
  const shown = shownPrice(p, now)
  return shown >= freeOver ? shown : shown + standardFee
}

/** What a product is compared within: Daraz's leaf category, or the site category when that is unknown. */
export function groupKey(p) {
  return p.darazCategoryId ?? 'c:' + p.categoryId
}

export function median(numbers) {
  if (numbers.length === 0) return null
  const sorted = [...numbers].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * For each product, the median landed price of the products in its group that belong to OTHER
 * shops; null with fewer than MIN_OTHERS of them. A shop cannot move the median it is measured
 * against, however many listings it has. Products with no shop and the house shop's arrive
 * with one shopKey.
 */
export function othersMedians(products) {
  const groups = new Map()
  for (const p of products) {
    let shops = groups.get(p.group)
    if (!shops) groups.set(p.group, (shops = new Map()))
    const prices = shops.get(p.shopKey)
    if (prices) prices.push(p.landed)
    else shops.set(p.shopKey, [p.landed])
  }
  const result = new Map()
  const memo = new Map() // group + shop → median: the same for every product of that shop in that group
  for (const p of products) {
    const key = JSON.stringify([p.group, p.shopKey])
    if (!memo.has(key)) {
      const others = []
      for (const [shopKey, prices] of groups.get(p.group)) if (shopKey !== p.shopKey) others.push(...prices)
      memo.set(key, others.length < MIN_OTHERS ? null : median(others))
    }
    result.set(p.id, memo.get(key))
  }
  return result
}

export function priceScore(landed, othersMedian) {
  if (othersMedian == null || !(othersMedian > 0)) return 0.5
  if (landed < OUTLIER_BELOW * othersMedian) return 0.5
  return clamp(1.5 - landed / othersMedian, 0, 1)
}

/** `deliveredOrders30`: distinct delivered orders of the last 30 days, never units. */
export function salesScore(deliveredOrders30) {
  return Math.min(1, Math.log(1 + Math.max(0, deliveredOrders30)) / Math.log(51))
}

/** The product's rating pulled towards 3.5 by five imagined reviews. No reviews: 0.7. */
export function ratingScore(rating, reviewCount) {
  return ((rating * reviewCount) + 3.5 * 5) / (reviewCount + 5) / 5
}

/** Fifteen points on a shop's first public day, none after four weeks. Given the first public moment and no listing date. */
export function newShopLift(publicSince, now) {
  const since = time(publicSince)
  if (since == null || Number.isNaN(since)) return 0
  const days = Math.max(0, (time(now) - since) / DAY_MS)
  return NEW_SHOP_LIFT * Math.max(0, 1 - days / NEW_SHOP_DAYS)
}

/**
 * The stored score. `price`, `sales` and `rating` are the three parts, each 0 to 1.
 * `productFeatured` is the admin's own pick (featured_by_admin) and nothing else: never the
 * flag the morning sync writes. `sponsored` is always 0 in this piece. Not rounded.
 */
export function rankScore({ price, sales, rating, tier, publicSince, productFeatured, shopFeatured, sponsored = 0 }, now) {
  const base = 100 * (
    WEIGHTS.price * price + WEIGHTS.sales * sales + WEIGHTS.rating * rating + WEIGHTS.standing * (STANDING[tier] ?? STANDING.NEW)
  )
  return base + newShopLift(publicSince, now)
    + (productFeatured ? FEATURED_PRODUCT_LIFT : 0) + (shopFeatured ? FEATURED_SHOP_LIFT : 0) + sponsored
}

/** The rule of src/lib/stock.ts: sold out only when stock is tracked and has run out. */
export function isInStock(p) {
  return !(p.trackInventory !== false && p.stock <= 0)
}

/**
 * The order of a list. Each key decides only when all earlier ones tie: in stock first; in
 * search the match tier; the score (the follower lift is already inside it); in search the
 * closeness of the spelling; newer first; id.
 */
export function compareRanked(a, b) {
  if (a.inStock !== b.inStock) return a.inStock ? -1 : 1
  const tier = (b.tier ?? 0) - (a.tier ?? 0)
  if (tier) return tier
  const score = b.score - a.score
  if (score) return score
  const closeness = (b.closeness ?? 0) - (a.closeness ?? 0)
  if (closeness) return closeness
  const newer = time(b.createdAt) - time(a.createdAt)
  if (newer) return newer
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * A row of `take` from an ordered list with at most `perShop` products of one shop; when that
 * leaves the row short it is filled with the next best regardless of shop. The row keeps the
 * ranked order. Items with no shop count as one shop.
 */
export function diversify(items, { perShop = PER_SHOP_IN_ROW, take }) {
  const perShopCount = new Map()
  const picked = new Set()
  for (let i = 0; i < items.length && picked.size < take; i++) {
    const shop = items[i].shopId ?? null
    const n = perShopCount.get(shop) ?? 0
    if (n >= perShop) continue
    perShopCount.set(shop, n + 1)
    picked.add(i)
  }
  for (let i = 0; i < items.length && picked.size < take; i++) picked.add(i)
  return items.filter((_, i) => picked.has(i))
}
