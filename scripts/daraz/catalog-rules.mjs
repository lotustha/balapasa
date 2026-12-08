// The rules that let one catalog job serve every shop. Pure: no database, no network, no clock.
// The house shop (TrendWave) goes through the pinned files exactly as daily-sync.mjs composes them today;
// a vendor shop differs only by what is written here: no family merge, a price rule, no switches of its
// own, no price hold, a guard sized for small catalogs, and a check of who already owns each SKU.
import { createHash } from 'node:crypto'
import { mergeFamilies } from './families.mjs'
import { mapProduct } from './map.mjs'
import { planSync } from './plan-sync.mjs'
import { limitSitePlan } from './controls.mjs'
import { PERCENT_MIN, PERCENT_MAX, applyMargin, defaultText, effectiveRule, ruleOfRow, underMargin, visible } from './margin.mjs'
import { asDefault, ruleWords, shopRuleOfRow } from './shop-rule.mjs'

/** The platform vendor's own shop. A product with no shop is treated everywhere as this shop's. */
export const HOUSE_SHOP_SLUG = 'trendwave'

// ── The price rule ───────────────────────────────────────────────────────────

// One source for the bounds: margin.mjs, which the browser bundles too.
export { PERCENT_MIN, PERCENT_MAX }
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
 *  - conflicts: everything else. Nothing moves between vendors, away from a connected shop, out of a banned
 *    shop (owner.shopBanned), or into or out of the house shop. */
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
      && !from.shopBanned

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

/** Daraz's answer → website products at Daraz's own prices, before any rule. Families ("Base : A", "Base : B")
 *  are merged for the house shop only: that is TrendWave's own naming habit, and on a stranger's catalog it
 *  would fuse unrelated products. */
export function mapDaraz(raw, shop, now) {
  if (shop.isHouse) return mergeFamilies(raw).map(p => mapProduct(p, now)).filter(Boolean)
  return raw.map(p => mapProduct(p, now)).filter(Boolean)
}

/** mapDaraz, with a vendor shop's percent (shop.pricePercent) applied. The house shop's price rule is fixed at
 *  0, whatever its row says. A catalog run prices through vendorPricing instead, which also knows the shop's
 *  rupee rule and each product's own rule. */
export function mapShop(raw, shop, now) {
  const all = mapDaraz(raw, shop, now)
  return shop.isHouse ? all : all.map(m => applyPriceRule(m, shop.pricePercent))
}

/** Map, set aside what `skip` names (conflicts; in a dry run also what would be moved), plan, trim by the
 *  shop's switches. A skipped SKU is left alone on both sides, so a product of this shop that is in conflict
 *  is not hidden as "gone from Daraz". With an empty `skip` and the house shop this is today's daily-sync.
 *  reprice(m, existingRow | undefined) → m': does all the pricing, from Daraz's own figures (housePricing,
 *  vendorPricing). noHold: product SKUs planSync never holds for size. Both absent = mapShop's prices. */
export function planShop(raw, existing, shop, controls, { applyHeld = false, now, skip = new Set(), reprice, noHold } = {}) {
  let all = reprice ? mapDaraz(raw, shop, now) : mapShop(raw, shop, now)
  if (reprice) {
    const rowOf = new Map(existing.filter(e => e.sku).map(e => [e.sku, e]))
    all = all.map(m => reprice(m, rowOf.get(m.sku)))
  }
  const mapped = skip.size ? all.filter(m => !skip.has(m.sku)) : all
  const site = skip.size ? existing.filter(e => !skip.has(e.sku)) : existing
  const options = planOptions(controls, shop, { applyHeld })
  // `full` is the plan before the switches trim it: darazFigures reads the price moves this run did not make.
  const full = planSync(mapped, site, noHold ? { ...options, noHold } : options)
  const { plan, off } = limitSitePlan(full, shopControls(controls, shop))
  return { mapped, plan, off, full }
}

// ── The house shop's margin over Daraz ───────────────────────────────────────

const sameMoney = (a, b) => (a == null || b == null ? a == null && b == null : Math.abs(Number(a) - Number(b)) < 0.005)
const money = x => (x == null ? null : Number(x))

/** What the shopper pays for a mapped variant on Daraz: its own price, or the product's when it has none. */
export const darazVariantPrice = (m, v) => v.price ?? visible(m)

// What housePricing and vendorPricing share: a product's own rule over the shop's, MANUAL, and noHold.
//   priceByShop    (m) → m': how a product with no rule of its own is priced
//   shopRuleMoves  whether priceByShop moves a price away from Daraz's
function rulePricing(all, pricing, shopDefault, priceByShop, shopRuleMoves) {
  const rows = new Map(pricing.products.map(r => [r.sku, r]))
  const variantRows = new Map(pricing.variants.map(v => [v.sku, v]))
  const ruleOf = sku => { const r = rows.get(sku); return r ? ruleOfRow(r.priceRule, r.priceRuleValue) : null }
  // The highest price among a product's options that carry their own: what a new option of a MANUAL product takes.
  const highestOwn = new Map()
  for (const v of pricing.variants) {
    if (v.price == null || v.isActive === false) continue
    const top = highestOwn.get(v.productSku)
    if (top == null || Number(v.price) > top) highestOwn.set(v.productSku, Number(v.price))
  }

  const reprice = m => {
    const rule = ruleOf(m.sku)
    if (!rule) return priceByShop(m)
    const effective = effectiveRule(rule, shopDefault)
    if (effective.mode === 'MANUAL') {
      const r = rows.get(m.sku)
      return {
        ...m,
        price: money(r.price),
        salePrice: money(r.salePrice),
        salePriceStartsAt: r.salePriceStartsAt ?? null,
        salePriceExpiresAt: r.salePriceExpiresAt ?? null,
        // An option Daraz added since: never Daraz's raw price beside prices the seller typed. It takes the
        // highest of the (active) options' own prices, or, when they carry none, the product's (null = the
        // product's). The same for an option Daraz brings back (its row is switched off: the price on it is from
        // before the seller's) and one that moves here from another product (its row is that product's).
        variants: (m.variants ?? []).map(v => {
          const h = variantRows.get(v.sku)
          return h && h.productSku === m.sku && h.isActive !== false ? { ...v, price: money(h.price) } : { ...v, price: highestOwn.get(m.sku) ?? null }
        }),
      }
    }
    return applyMargin(m, effective)
  }

  const noHold = new Set()
  for (const m of all) {
    const r = rows.get(m.sku)
    if (!r || r.darazPrice == null) continue
    if (!ruleOf(m.sku) && !shopRuleMoves) continue
    if (!sameMoney(r.darazPrice, m.price) || !sameMoney(r.darazSalePrice, m.salePrice)) continue
    const moved = (m.variants ?? []).some(v => {
      const h = variantRows.get(v.sku)
      return h && h.darazPrice != null && !sameMoney(h.darazPrice, darazVariantPrice(m, v))
    })
    if (!moved) noHold.add(m.sku)
  }

  const rules = pricing.products.map(r => ruleOfRow(r.priceRule, r.priceRuleValue)).filter(Boolean)
  const manual = rules.filter(r => r.mode === 'MANUAL').length
  return { reprice, noHold, own: rules.length - manual, manual }
}

/**
 * The house shop's margin for one run. Pure.
 *   all          mapDaraz's output: Daraz's own figures, before any rule
 *   pricing      { products: [{ sku, priceRule, priceRuleValue, darazPrice, darazSalePrice, price, salePrice,
 *                  salePriceStartsAt, salePriceExpiresAt }], variants: [{ sku, productSku, price, darazPrice, isActive }] },
 *                the stored rows of this shop
 *   shopDefault  { mode, value } from the controls (marginMode, marginValue)
 * → { reprice, noHold, summary }
 *   reprice  SAME: the product itself. AMOUNT/PERCENT: applyMargin. MANUAL: the site row's prices, sale dates and
 *            variant prices (a variant with no row of this product, new from Daraz, takes the highest of the
 *            options' own prices, or the product's when they carry none).
 *   noHold   products under a rule (their own, or a default margin) whose stored Daraz figures (the product's,
 *            and every variant's that has one) equal this run's: the move then comes from the rule, not Daraz.
 *            With no default and no product rules it is empty, so the price hold is today's.
 *   summary  the run summary line, or null when no default and no product rule exist.
 */
export function housePricing(all, pricing, shopDefault) {
  const followers = effectiveRule(null, shopDefault)
  const hasDefault = underMargin(followers)
  const r = rulePricing(all, pricing, shopDefault, m => applyMargin(m, followers), hasDefault)
  const summary = hasDefault || r.own + r.manual
    ? `margin: default ${defaultText(shopDefault)} | ${r.own} with own rule | ${r.manual} manual`
    : null
  return { reprice: r.reprice, noHold: r.noHold, summary }
}

/**
 * A seller shop's prices for one run. Pure. `all` and `pricing` as housePricing's.
 *   shop  { priceRule, pricePercent, priceAmount } of its shops row (shop-rule.mjs shopRuleOfRow)
 * → { reprice, noHold, summary }
 *   reprice  a product with its own rule: as housePricing (SAME, AMOUNT, PERCENT, MANUAL). Any other product
 *            takes the shop's rule: applyMargin, or, for a shop that was never given a rule by the seller-rule
 *            feature (price_rule NULL), applyPriceRule with its percent, which is what every run did before.
 *   noHold   as housePricing's. A vendor shop has no hold for size (planOptions), so today nothing reads it.
 *   summary  null for a shop on its old percent with no product rules: its run reads as it always did.
 */
export function vendorPricing(all, pricing, shop) {
  const rule = shopRuleOfRow(shop)
  const shopDefault = asDefault(rule)
  const followers = effectiveRule(null, shopDefault)
  const priceByShop = rule.legacy ? m => applyPriceRule(m, shop.pricePercent) : m => applyMargin(m, followers)
  const r = rulePricing(all, pricing, shopDefault, priceByShop, rule.mode !== 'SAME')
  const summary = !rule.legacy || r.own + r.manual
    ? `price rule: ${ruleWords(rule)} | ${r.own} with own rule | ${r.manual} set by the seller`
    : null
  return { reprice: r.reprice, noHold: r.noHold, summary }
}

/**
 * The Daraz figures to store after a run: Daraz's own prices (from `all`, never the repriced products) for every
 * product planned (`planned`) and its variants.
 *   full           planSync's plan before the switches trimmed it (planShop's `full`)
 *   pricesApplied  false when the website prices switch is off: no price move of `full` was made this run
 * The stored figures are the Daraz prices the website's prices were last brought in step with. So a product
 * with a price move this run did not make (held for its size, rejected by an admin, or left out by the switch)
 * stores nothing, with or without figures stored before: the next run still measures Daraz's whole move against
 * the website and holds it, instead of releasing it as a rule move, and a rule save or default margin applied
 * meanwhile reprices from the figures the website's price came from (or waits, when there are none).
 * One exception, so a rule saved before the first run after deploy is not held for ever: nothing is stored yet
 * and the website's prices equal Daraz's own of this run. The whole move then comes from the rule; the figures
 * are stored and the next run releases it (housePricing's noHold).
 *   regular        darazRegularPrices(raw): each option's regular Daraz price, stored beside the price the
 *                  shopper pays for it, so a rule applied after a sale has ended does not price from the sale
 * → { products: [{ sku, price, salePrice }], variants: [{ sku, price, regularPrice }] }
 */
export function darazFigures(all, planned, full, pricing, { pricesApplied = true, regular = null } = {}) {
  const pending = new Set([
    ...full.priceChanges.filter(c => c.held || (!pricesApplied && c.priceChanged !== false)).map(c => c.sku),
    ...full.variantChanges.filter(vc => vc.priceUpdates.some(u => u.held || !pricesApplied)).map(vc => vc.productSku),
  ])
  const rowOf = new Map(pricing.products.map(r => [r.sku, r]))
  const variantRows = new Map(pricing.variants.map(v => [v.sku, v]))
  // The website still shows Daraz's own prices of this run, so nothing Daraz did is waiting: only a rule is.
  const inStep = m => {
    const r = rowOf.get(m.sku)
    if (!r || r.darazPrice != null) return false
    if (!sameMoney(r.price, m.price) || !sameMoney(r.salePrice, m.salePrice)) return false
    return (m.variants ?? []).every(v => {
      const h = variantRows.get(v.sku)
      return !h || h.productSku !== m.sku || sameMoney(h.price, v.price)
    })
  }
  const daraz = new Map(all.map(m => [m.sku, m]))
  const products = [], variants = []
  for (const p of planned) {
    const m = daraz.get(p.sku)
    if (!m) continue
    if (pending.has(m.sku) && !inStep(m)) continue
    products.push({ sku: m.sku, price: m.price, salePrice: m.salePrice ?? null })
    for (const v of m.variants ?? []) variants.push({ sku: v.sku, price: darazVariantPrice(m, v), regularPrice: regular?.get(v.sku) ?? null })
  }
  return { products, variants }
}

/** raw → Map from a variant's SKU (DZ-<SkuId>) to its regular Daraz price: `price`, whatever sale is running. */
export function darazRegularPrices(raw) {
  const out = new Map()
  for (const item of raw) {
    for (const s of item.skus ?? []) {
      if (s.SkuId == null || s.SkuId === '' || !(Number(s.price) > 0)) continue
      out.set(`DZ-${s.SkuId}`, Number(s.price))
    }
  }
  return out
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

// ── The admin blacklist ──────────────────────────────────────────────────────
// Copies of src/lib/catalog/blacklist.ts's wording; catalog-rules.test.mjs holds them equal.

export const NOT_COPIED_BLOCKED = 'blocked by Bala Pasa'
export const NOT_COPIED_LOOKALIKE = 'looks like a blocked item'

const fold = s => String(s ?? '').trim().toLowerCase()

/** raw → (m) → the case-folded SellerSku values of the raw item(s) behind mapped product m: its own item
 *  (from its sku) and, for a merged family, the item each variant came from (from the variant's SkuId). */
export function sellerSkusOfRaw(raw) {
  const byItem = new Map(), itemOfSkuId = new Map()
  for (const item of raw) {
    byItem.set(String(item.item_id), item)
    for (const s of item.skus ?? []) if (s.SkuId != null && s.SkuId !== '') itemOfSkuId.set(String(s.SkuId), String(item.item_id))
  }
  return m => {
    const items = new Set([m.sku.replace(/\D/g, '')])
    for (const v of m.variants ?? []) {
      const item = itemOfSkuId.get(String(v.sku).replace(/\D/g, ''))
      if (item) items.add(item)
    }
    const out = new Set()
    for (const id of items) for (const s of byItem.get(id)?.skus ?? []) if (fold(s.SellerSku)) out.add(fold(s.SellerSku))
    return [...out]
  }
}

/**
 * Which mapped products the admin blacklist covers. The mapped objects carry no item ids: a product's is
 * its sku's digits, a variant's is itemOfSku.get(v.sku).
 *   blocked    its sku or a variant's is a block's sku, or one of its item ids is in a block's darazItemIds,
 *              or a SellerSku 'TW-<SkuId>' names 'DZ-<SkuId>' that is a block's sku (a mirror copy synced back)
 *   lookalike  not blocked, and a SellerSku is in the sellerSkus of a block of the same vendor (a relist);
 *              or, while such a block has no sellerSkus yet (no run has seen the blocked item since the
 *              block), the product's name or content hash is the blocked product's
 *   fills      for each block matched by sku or item id that has no sellerSkus yet: the item's SellerSku values
 *   mirrors    for each block a TW- mirror copy matched (and nothing direct): the copy's item ids, which the run
 *              adds to the block's darazItemIds so the reconcile also hides a copy whose row is already here
 * Only creation is skipped for these: a row already on the site is synced as any other and stays hidden.
 */
export function blockedSkus(mapped, blocks, itemOfSku, sellerSkusOf, vendorId) {
  const bySku = new Map(), byItem = new Map()
  for (const b of blocks) {
    if (b.sku) bySku.set(b.sku, b)
    for (const id of b.darazItemIds ?? []) byItem.set(String(id), b)
  }
  const blocked = new Set(), lookalike = new Set()
  const fills = new Map(), mirrors = new Map()
  const same = vendorId ? blocks.filter(b => b.vendorId === vendorId) : []
  const unseen = same.filter(b => !(b.sellerSkus ?? []).length)
  for (const m of mapped) {
    const variants = m.variants ?? []
    const skus = [m.sku, ...variants.map(v => v.sku)]
    const items = [m.sku.replace(/\D/g, ''), ...variants.map(v => itemOfSku.get(v.sku)).filter(Boolean).map(String)]
    const direct = new Set([...skus.map(s => bySku.get(s)), ...items.map(i => byItem.get(i))].filter(Boolean))
    const sellerSkus = sellerSkusOf(m)
    const copies = sellerSkus.filter(s => /^tw-\d+$/.test(s)).map(s => bySku.get(`DZ-${s.slice(3)}`)).filter(Boolean)
    if (direct.size || copies.length) {
      blocked.add(m.sku)
      for (const b of direct) {
        if ((b.sellerSkus ?? []).length || !sellerSkus.length) continue
        fills.set(b.id, [...new Set([...(fills.get(b.id) ?? []), ...sellerSkus])])
      }
      if (!direct.size) for (const b of copies) mirrors.set(b.id, [...new Set([...(mirrors.get(b.id) ?? []), ...items])])
      continue
    }
    if (!vendorId) continue
    if (sellerSkus.some(s => same.some(b => (b.sellerSkus ?? []).map(fold).includes(s)))) { lookalike.add(m.sku); continue }
    const name = foldName(m.name)
    const hash = unseen.length ? contentHash(m) : null
    if (unseen.some(b => (b.productName && foldName(b.productName) === name) || (b.contentHash && b.contentHash === hash))) lookalike.add(m.sku)
  }
  return {
    blocked, lookalike,
    fills: [...fills].map(([blockId, sellerSkus]) => ({ blockId, sellerSkus })),
    mirrors: [...mirrors].map(([blockId, itemIds]) => ({ blockId, itemIds })),
  }
}

const foldName = s => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

/** The plan's create list without what blockedSkus matched, and one report line for each product left out. */
export function withoutBlocked(create, { blocked, lookalike }) {
  const kept = [], lines = []
  for (const m of create) {
    const why = blocked.has(m.sku) ? NOT_COPIED_BLOCKED : lookalike.has(m.sku) ? NOT_COPIED_LOOKALIKE : null
    if (why) lines.push(`  NOT COPIED  ${m.name.slice(0, 70)}: ${why}`)
    else kept.push(m)
  }
  return { create: kept, lines }
}
