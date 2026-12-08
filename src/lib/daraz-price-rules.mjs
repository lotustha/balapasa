// The pure parts of the product edit page's Daraz price card and the default margin (src/lib/daraz-price.ts
// does the reading and writing). No database, no network, no @/ imports: daraz-price-rules.test.mjs loads it
// under plain node. The rule maths is margin.mjs's, the same the daily sync applies, so a rule applied here and
// the next sync give the same figures and a margin is never applied twice.
import { compare, effectiveRule, priceWith, ruleOfRow, visible } from '../../scripts/daraz/margin.mjs'
import { effectivePrice, saleOf } from '../../scripts/daraz/map.mjs'

const money = x => (x == null ? null : Number(x))
const same = (a, b) => (a == null || b == null ? a == null && b == null : Math.abs(Number(a) - Number(b)) < 0.005)
const sameTime = (a, b) => (a == null || b == null ? a == null && b == null : new Date(a).getTime() === new Date(b).getTime())
const iso = d => (d == null ? null : new Date(d).toISOString())
// What plan-sync.mjs measures a move by: the sale price when it is below the price.
const paid = p => (p.salePrice != null && Number(p.salePrice) < Number(p.price) ? Number(p.salePrice) : Number(p.price))
const round1 = n => Math.round(n * 10) / 10

/** A product row's stored rule → { mode, value } as the card shows it; no rule (or one that does not parse) is DEFAULT. */
export function ruleState(priceRule, priceRuleValue) {
  const rule = ruleOfRow(priceRule, priceRuleValue)
  return rule ? { mode: rule.mode, value: rule.value } : { mode: 'DEFAULT', value: 0 }
}

/**
 * The card's state (DarazPriceState in daraz-price.ts) of an eligible product.
 *   product   { price, salePrice, darazPrice, darazSalePrice, darazPriceAt, priceRule, priceRuleValue }
 *   variants  [{ id, title, sku, isActive, darazPrice, price }]
 *   saleLive  isSaleLive(product), from the caller (sale-status.ts is TypeScript)
 *   listed    what Check now found; null when not known
 * @param {{ product: any, variants: any[], shopDefault: { mode: string, value: number } | null, saleLive: boolean, listed?: boolean | null }} args
 */
export function buildState({ product, variants, shopDefault, saleLive, listed = null }) {
  const darazPrice = money(product.darazPrice)
  const darazSalePrice = money(product.darazSalePrice)
  const darazVisible = visible({ price: darazPrice, salePrice: darazSalePrice })
  const price = Number(product.price)
  const salePrice = money(product.salePrice)
  const siteVisible = saleLive && salePrice != null ? salePrice : price
  const rule = ruleState(product.priceRule, product.priceRuleValue)
  const defaults = { mode: shopDefault?.mode ?? 'NONE', value: Number(shopDefault?.value) || 0 }
  return {
    eligible: true,
    daraz: { price: darazPrice, salePrice: darazSalePrice, visible: darazVisible, checkedAt: iso(product.darazPriceAt) },
    site: { price, salePrice, visible: siteVisible },
    variants: variants.map(v => ({
      id: v.id, title: v.title, sku: v.sku ?? null, isActive: v.isActive !== false,
      darazPrice: money(v.darazPrice), sitePrice: v.price == null ? siteVisible : Number(v.price),
    })),
    rule,
    shopDefault: defaults,
    effective: effectiveRule(ruleOfRow(product.priceRule, product.priceRuleValue), defaults),
    comparison: compare(darazVisible, siteVisible),
    listed,
    // The stored price fields as they are: after a rule is applied the edit form takes these over, so a later
    // form save writes them back unchanged (a variant with no own price stays null, shown blank there).
    form: {
      price, salePrice,
      salePriceStartsAt: iso(product.salePriceStartsAt), salePriceExpiresAt: iso(product.salePriceExpiresAt),
      variants: variants.map(v => ({ id: v.id, price: money(v.price) })),
    },
  }
}

/**
 * What applying `effective` to the stored Daraz figures writes. null for MANUAL or before a Daraz price is stored
 * (the rule then waits for the next sync or Check now).
 *   → { product: { price, salePrice, salePriceStartsAt, salePriceExpiresAt },
 *       variants: [{ id, price }]   only the variants whose price moves,
 *       history: { oldPrice, newPrice, oldSalePrice, newSalePrice, changePercent } | null   when price or sale moved,
 *       changed: boolean }          anything to write at all
 * Only active variants with a stored Daraz figure are priced. That figure is what the shopper pays for the
 * option on Daraz (darazPrice, the option's own special price included), as the sync prices it. One exception:
 * the product has a stored Daraz sale that is not being kept (it has ended on the website). The options' stored
 * figures may then be that sale's, so they are priced from their regular Daraz price (darazRegularPrice); an
 * option whose regular price is not stored yet (a row no sync has written since that column was added) is left
 * as it is, and the next sync prices it. A product with no stored sale never takes this path: an option's own
 * special price is independent of the product's sale and stays.
 * A sale that remains keeps its dates; a sale that goes takes its dates with it.
 * A website sale whose end has passed is not brought back from the stored figures: they may be as old as that
 * sale (the sync keeps them while it holds the sale's removal), and a sale with its dates cleared would be live
 * and open-ended. The sale is dropped; the daily sync, which knows Daraz's current sale and its window, sets the
 * next one. Only `fresh` figures (Check now has just read the live listing) put a sale back, without dates.
 */
export function planReprice(product, variants, effective, now = new Date(), { fresh = false } = {}) {
  if (effective?.mode === 'MANUAL' || product.darazPrice == null) return null
  const expired = product.salePriceExpiresAt != null && new Date(product.salePriceExpiresAt) <= now
  // A sale is only re-priced, never started, from the stored figures: with no sale running on the website (none,
  // or one that has ended and was dropped by an earlier apply) the stored sale may be stale and has no dates.
  const keepSale = fresh || (product.salePrice != null && !expired)
  const droppedSale = !keepSale && product.darazSalePrice != null
  const figureOf = v => (droppedSale ? v.darazRegularPrice : v.darazPrice)
  const priced = variants.filter(v => v.isActive !== false && figureOf(v) != null)
  const r = priceWith(effective, {
    price: Number(product.darazPrice),
    salePrice: keepSale ? money(product.darazSalePrice) : null,
    variants: priced.map(v => ({ key: v.id, price: Number(figureOf(v)) })),
  })
  if (!r || r.price == null) return null

  let startsAt = product.salePriceStartsAt ?? null
  let expiresAt = product.salePriceExpiresAt ?? null
  if (r.salePrice == null || expired) { startsAt = null; expiresAt = null }
  const next = { price: r.price, salePrice: r.salePrice, salePriceStartsAt: startsAt, salePriceExpiresAt: expiresAt }

  const old = { price: Number(product.price), salePrice: money(product.salePrice) }
  const priceMoved = !same(old.price, next.price) || !same(old.salePrice, next.salePrice)
  const datesMoved = !sameTime(product.salePriceStartsAt, startsAt) || !sameTime(product.salePriceExpiresAt, expiresAt)
  const variantWrites = priced
    .map((v, i) => ({ id: v.id, price: r.variants[i].price }))
    .filter((w, i) => !same(priced[i].price, w.price))

  let history = null
  if (priceMoved) {
    // An ended sale was not what the customer paid: the move is measured from the regular price.
    const before = expired ? old.price : paid(old), after = paid(next)
    history = {
      oldPrice: old.price, newPrice: next.price, oldSalePrice: old.salePrice, newSalePrice: next.salePrice,
      changePercent: before > 0 ? round1(((after - before) / before) * 100) : 0,
    }
  }
  return { product: next, variants: variantWrites, history, changed: priceMoved || datesMoved || variantWrites.length > 0 }
}

// ── Approving a held price ──────────────────────────────────────────────────

export const HELD_MANUAL = 'This product is set to Manual, so prices from Daraz are not applied to it. Reject this change, or change the product\'s rule first.'

/**
 * What approving a held move (a price_history row the sync wrote as HELD) writes to its product.
 *   → { error, status } for a house Daraz product whose rule is MANUAL: the sync leaves its prices alone, and so
 *     does an approval (a row written before the rule was set would otherwise slip through);
 *   → { data } otherwise: the row's price and sale price. For a Daraz product (SKU DZ-<item id>) the stored Daraz
 *     figures are cleared with them. They are still the ones from before the move (the sync does not store a held
 *     move), so a rule save or a default margin applied before the next sync would reprice from the old Daraz
 *     price and undo the approval. Cleared, those applies wait, and the next sync stores Daraz's current figures.
 * A row worked out under an earlier rule never reaches here: saving a rule takes its HELD rows out of the queue.
 */
export function approveHeldWrite(product, row, effective) {
  const daraz = /^DZ-\d+$/.test(String(product.sku ?? ''))
  if (daraz && effective?.mode === 'MANUAL') return { error: HELD_MANUAL, status: 409 }
  const data = { price: Number(row.newPrice), salePrice: money(row.newSalePrice) }
  return { data: daraz ? { ...data, darazPrice: null, darazSalePrice: null, darazPriceAt: null } : data }
}

// ── Check now ───────────────────────────────────────────────────────────────

const itemIdOfSku = sku => /^DZ-(\d+)$/.exec(String(sku ?? ''))?.[1] ?? null

/** The Daraz items to read for a product: its own (from its DZ- SKU) and each distinct item of its variants. */
export function itemIdsOf(product, variants) {
  const ids = [itemIdOfSku(product.sku), ...variants.map(v => (v.darazItemId == null ? null : String(v.darazItemId)))]
  return [...new Set(ids.filter(Boolean))]
}

/** One /product/item/get per item, read only. get is api.mjs's darazGet, or a stand-in in tests. Errors are thrown. */
export async function fetchItems(get, itemIds, accessToken) {
  const items = []
  for (const id of itemIds) items.push((await get('/product/item/get', { item_id: String(id) }, { accessToken }))?.data ?? null)
  return items
}

/**
 * The live listing's prices, the way map.mjs prices a product: the cheapest active SKU (by what the shopper pays)
 * is the product's price, its sale by saleOf. A variant's Daraz price is what the shopper pays for its SKU, which is
 * what the sync stores. A variant is matched by its darazSkuId or its DZ-<SkuId> SKU.
 *   items     /product/item/get `data` objects (null for an item Daraz did not return)
 *   → { listed: false } when nothing is active, else { listed: true, price, salePrice, variants: [{ id, darazPrice, darazRegularPrice }] }
 * @returns {{ listed: false } | { listed: true, price: number, salePrice: number | null, variants: { id: string, darazPrice: number, darazRegularPrice: number }[] }}
 */
export function readListing(items, variants, now = new Date()) {
  const skus = new Map()
  for (const item of items) {
    if (!item || (item.status != null && item.status !== 'Active')) continue
    for (const s of item.skus ?? []) {
      if (s.Status !== 'active' || !(Number(s.price) > 0) || s.SkuId == null) continue
      if (!skus.has(String(s.SkuId))) skus.set(String(s.SkuId), s)
    }
  }
  if (skus.size === 0) return { listed: false }
  const all = [...skus.values()]
  const base = all.reduce((best, s) => (effectivePrice(s, now) < effectivePrice(best, now) ? s : best))
  const out = []
  for (const v of variants) {
    const skuId = v.darazSkuId != null && skus.has(String(v.darazSkuId)) ? String(v.darazSkuId) : itemIdOfSku(v.sku)
    const s = skuId == null ? null : skus.get(skuId)
    if (s) out.push({ id: v.id, darazPrice: effectivePrice(s, now), darazRegularPrice: Number(s.price) })
  }
  return { listed: true, price: Number(base.price), salePrice: saleOf(base, now)?.salePrice ?? null, variants: out }
}

// ── The shop default ────────────────────────────────────────────────────────

const EXAMPLES = 10

/**
 * A new shop default over the house products that follow it: no own rule (ruleOfRow null) and a stored Daraz price.
 *   products  [{ name, price, salePrice, salePriceStartsAt, salePriceExpiresAt, darazPrice, darazSalePrice,
 *                priceRule, priceRuleValue, variants: [...] }]
 *   isLive    isSaleLive, for the examples' old price
 *   → { total, changes, examples: [{ name, old, new }] (at most 10), planned: [{ product, plan }] (the changes) }
 */
export function previewDefault(products, shopDefault, { now = new Date(), isLive }) {
  const effective = effectiveRule(null, shopDefault)
  const followers = products.filter(p => p.darazPrice != null && ruleOfRow(p.priceRule, p.priceRuleValue) == null)
  const planned = []
  for (const p of followers) {
    const plan = planReprice(p, p.variants ?? [], effective, now)
    if (plan?.changed) planned.push({ product: p, plan })
  }
  const shown = p => (isLive(p) && p.salePrice != null ? Number(p.salePrice) : Number(p.price))
  return {
    total: followers.length,
    changes: planned.length,
    examples: planned.slice(0, EXAMPLES).map(({ product, plan }) => ({ name: product.name, old: shown(product), new: visible(plan.product) })),
    planned,
  }
}
