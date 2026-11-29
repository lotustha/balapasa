// The rules that let one catalog job serve every shop. Pure: no database, no network, no clock.
// The house shop (TrendWave) goes through the pinned files exactly as daily-sync.mjs composes them today;
// a vendor shop differs only by what is written here: no family merge, a price rule, no switches of its
// own, no price hold, a guard sized for small catalogs, and a check of who already owns each SKU.
import { createHash } from 'node:crypto'
import { mergeFamilies } from './families.mjs'
import { mapProduct } from './map.mjs'
import { planSync } from './plan-sync.mjs'
import { limitSitePlan } from './controls.mjs'

/** The platform vendor's own shop. A product with no shop is treated everywhere as this shop's. */
export const HOUSE_SHOP_SLUG = 'trendwave'

// ── The price rule ───────────────────────────────────────────────────────────

export const PERCENT_MIN = -50
export const PERCENT_MAX = 100
const PERCENT_ERROR = `Enter a percentage between ${PERCENT_MIN} and ${PERCENT_MAX}`

/** What a vendor typed → { percent } with one decimal place, or { error }. */
export function parsePercent(raw) {
  let n = NaN
  if (typeof raw === 'number') n = raw
  else if (typeof raw === 'string' && /^[+-]?\d+(\.\d+)?$/.test(raw.trim())) n = Number(raw.trim())
  if (!Number.isFinite(n) || n < PERCENT_MIN || n > PERCENT_MAX) return { error: PERCENT_ERROR }
  return { percent: Math.round(n * 10) / 10 || 0 }
}

/** Website price = Daraz price × (1 + percent ÷ 100), a whole rupee, never below 1.
 *  Percent 0 skips the step: the mapped product itself comes back, not a rounded copy. */
export function applyPriceRule(mapped, percent) {
  const p = Number(percent)
  if (!Number.isFinite(p) || p === 0) return mapped
  const factor = 1 + p / 100
  const priced = x => (x == null ? null : Math.max(1, Math.round(Number(x) * factor)))
  const out = {
    ...mapped,
    price: priced(mapped.price),
    salePrice: priced(mapped.salePrice),
    variants: (mapped.variants ?? []).map(v => ({ ...v, price: priced(v.price) })),
  }
  // Rounding can close the gap: a sale that is no longer below the price is no sale.
  if (out.salePrice != null && !(out.salePrice < out.price)) {
    out.salePrice = null
    out.salePriceStartsAt = null
    out.salePriceExpiresAt = null
  }
  return out
}

// ── Switches ─────────────────────────────────────────────────────────────────

/** The house shop obeys Settings → Daraz exactly. Any other shop has no switches beyond catalogSync:
 *  Daraz is the master, and the owner's phone is never alerted about a vendor's catalog. */
export function shopControls(controls, shop) {
  if (shop.isHouse) return controls
  return {
    ...controls,
    websiteSync: Boolean(shop.catalogSync),
    websitePrices: true,
    websiteNewProducts: true,
    websiteHideRemoved: true,
    websiteVariants: true,
    websiteStock: true,
    homepageFlags: true,
    categoryArt: false,
    notifyChanges: false,
  }
}

/** planSync's options. A vendor shop has no price hold: a large move on Daraz is the seller's own decision.
 *  (A price that is not a number is still held by planSync for every shop.) */
export function planOptions(controls, shop, { applyHeld = false } = {}) {
  if (shop.isHouse) return { applyHeld, holdOver: controls.priceHoldPercent / 100 }
  return { applyHeld: true, holdOver: Infinity }
}

// ── The half-catalog guard ───────────────────────────────────────────────────

/** Below this many active products a vendor shop may shrink by any amount, as long as Daraz returned something. */
export const SMALL_SHOP = 20

/** null, or why this Daraz answer must not be copied. The house shop's rule is today's, and --accept-shrink
 *  does not apply to it. */
export function catalogGuard(mappedCount, activeOnSite, { isHouse, acceptShrink = false, ratio = 0.5 }) {
  const message = `Daraz returned ${mappedCount} sellable products but the site has ${activeOnSite}; refusing to sync`
  if (isHouse) return activeOnSite > 0 && mappedCount < activeOnSite * ratio ? message : null
  if (acceptShrink) return null
  if (activeOnSite > 0 && mappedCount === 0) return message
  if (activeOnSite < SMALL_SHOP) return null
  return mappedCount < activeOnSite * ratio ? message : null
}

// ── Who owns a SKU ───────────────────────────────────────────────────────────

/** Splits the mapped products by who already holds their SKUs on the site.
 *  `owners`: Map sku → { productId, shopId, vendorId, shopStatus, connectionStatus, sellerId } for every product
 *  and variant SKU of the Daraz answer that is on the site; a row with no shop is the house shop's.
 *  `shop`: { shopId, vendorId, sellerId, houseShopId }; on a database with no house shop row both ids are null.
 *  - own: nothing of it is held by another shop.
 *  - move: everything held of it is held by one other shop of the same vendor, on the same Daraz seller account,
 *    that is archived or no longer connected. One entry per product row to move.
 *  - conflicts: everything else. Nothing moves between vendors, away from a connected shop, or into or out of
 *    the house shop. */
export function splitConflicts(mapped, owners, shop) {
  const house = shop.houseShopId ?? null
  const me = shop.shopId ?? null
  const own = [], move = [], conflicts = []

  for (const m of mapped) {
    const held = [m.sku, ...(m.variants ?? []).map(v => v.sku)]
      .map(sku => owners.get(sku))
      .filter(Boolean)
      .map(o => ({ ...o, shopId: o.shopId ?? house }))
    const others = held.filter(o => o.shopId !== me)
    if (others.length === 0) { own.push(m); continue }

    const from = others[0]
    const movable = others.length === held.length
      && others.every(o => o.shopId === from.shopId)
      && me !== house
      && from.shopId !== house
      && Boolean(from.vendorId) && from.vendorId === shop.vendorId
      && Boolean(from.sellerId) && String(from.sellerId) === String(shop.sellerId ?? '')
      && (from.shopStatus === 'ARCHIVED' || from.connectionStatus !== 'CONNECTED')

    if (!movable) { conflicts.push({ sku: m.sku, name: m.name, ownerShopId: from.shopId }); continue }
    for (const productId of new Set(others.map(o => o.productId))) {
      move.push({ productId, sku: m.sku, name: m.name, fromShopId: from.shopId })
    }
  }
  return { own, move, conflicts }
}

// ── Content ──────────────────────────────────────────────────────────────────

/** What a customer reads about a product, as one fingerprint. Prices and stock are not content. */
export function contentHash(m) {
  return createHash('sha256').update(JSON.stringify([m.name, m.description, m.brand, m.images])).digest('hex')
}

/** The products already on the site whose Daraz title, description, brand or pictures changed since the last copy. */
export function planContent(mapped, existing) {
  const bySku = new Map(existing.map(e => [e.sku, e]))
  const out = []
  for (const m of mapped) {
    const e = bySku.get(m.sku)
    if (!e) continue
    const hash = contentHash(m)
    if (e.contentHash === hash) continue
    out.push({ id: e.id, name: m.name, description: m.description, brand: m.brand, images: m.images, contentHash: hash })
  }
  return out
}

// ── Which shops, which reviews ───────────────────────────────────────────────

/** The shops catalog-sync.mjs copies: never the house shop (daily-sync.mjs does that one), never a shop whose
 *  catalog copying is off. `only` narrows it to one slug. */
export function pickCatalogShops(shops, { only } = {}) {
  return shops.filter(s => s.slug !== HOUSE_SHOP_SLUG && s.catalogSync && (!only || s.slug === only))
}

/** One review queue for every listed shop: never-checked products first, then the oldest check, then id. */
export function orderReviewQueue(products) {
  const at = p => (p.reviewsCheckedAt == null ? -Infinity : new Date(p.reviewsCheckedAt).getTime())
  return [...products].sort((a, b) => {
    const x = at(a), y = at(b)
    if (x !== y) return x < y ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

// ── The composition ──────────────────────────────────────────────────────────

/** Daraz's answer → website products. Families ("Base : A", "Base : B") are merged for the house shop only:
 *  that is TrendWave's own naming habit, and on a stranger's catalog it would fuse unrelated products.
 *  The house shop's price rule is fixed at 0, whatever its row says. */
export function mapShop(raw, shop, now) {
  if (shop.isHouse) return mergeFamilies(raw).map(p => mapProduct(p, now)).filter(Boolean)
  return raw.map(p => mapProduct(p, now)).filter(Boolean).map(m => applyPriceRule(m, shop.pricePercent))
}

/** Map, set aside what `skip` names (conflicts; in a dry run also what would be moved), plan, trim by the
 *  shop's switches. A skipped SKU is left alone on both sides, so a product of this shop that is in conflict
 *  is not hidden as "gone from Daraz". With an empty `skip` and the house shop this is today's daily-sync. */
export function planShop(raw, existing, shop, controls, { applyHeld = false, now, skip = new Set() } = {}) {
  const all = mapShop(raw, shop, now)
  const mapped = skip.size ? all.filter(m => !skip.has(m.sku)) : all
  const site = skip.size ? existing.filter(e => !skip.has(e.sku)) : existing
  const { plan, off } = limitSitePlan(planSync(mapped, site, planOptions(controls, shop, { applyHeld })), shopControls(controls, shop))
  return { mapped, plan, off }
}

/** Daraz's own ids for the rows of this answer. Products from the mapped list; variants from the raw answer,
 *  so that a variant of a merged family carries the item id of the Daraz item it came from. */
export function darazIds(raw, mapped) {
  const products = mapped.map(m => ({ sku: m.sku, itemId: m.sku.replace(/\D/g, ''), categoryId: m.darazCategoryId }))
  const variants = []
  for (const item of raw) {
    for (const s of item.skus ?? []) {
      if (s.SkuId == null || s.SkuId === '') continue
      variants.push({ sku: `DZ-${s.SkuId}`, itemId: String(item.item_id), skuId: String(s.SkuId) })
    }
  }
  return { products, variants }
}
