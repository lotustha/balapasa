// What a seller's price saves decide, apart from the database calls that carry them out
// (src/lib/vendor/product-price.ts and setPriceRule in queries.ts). Pure: no database, no @/ imports, so
// price-save.test.mjs runs every decision under plain node: who may price a product, what one save writes,
// what a shop's rule writes to its whole catalog, and the rule a new shop starts on.
import { effectiveRule, parseRule, ruleOfRow } from '../../../scripts/daraz/margin.mjs'
import { asDefault, newShopRule, shopRuleColumns, shopRuleOfRow } from '../../../scripts/daraz/shop-rule.mjs'
import { planReprice, previewDefault } from '../daraz-price-rules.mjs'
import { planManual } from './manual-price.mjs'

/** price_history.source of a price the seller typed, and of a rule applied from the stored Daraz figures. */
export const TYPED_SOURCE = 'seller-price'
export const RULE_SOURCE = 'margin-rule'

export const NOT_DARAZ = 'This product was not copied from Daraz, so it has no Daraz price to follow.'
export const SAVE_TOO_SLOW = 'Changing the prices took too long, so nothing was saved: your rule and your prices are as they were. Try again in a few minutes.'
export const PLATFORM_SHOP_RULE = 'This is one of the platform\'s own shops. Its website prices are not set by a seller\'s rule.'
export const HOUSE_SHOP_RULE = 'Website prices for this shop are managed in Settings, Daraz'
/** A product made on the website (master SITE) has no Daraz price: its seller prices it in the product editor. */
export const SITE_PRODUCT_PRICE = "Set this product's price in its editor."

/** Prisma's code for an interactive transaction that ran past its time: everything in it is rolled back. */
export const isTimeout = e => e?.code === 'P2028'

// ── Who ──────────────────────────────────────────────────────────────────────

/**
 * The WHERE that finds a product its caller may price, or null when the caller may price none: the platform
 * vendor (its Daraz products are priced from the admin's edit page), anyone who is not an owner of the account
 * (shops.manage), an owner with no shop. The product must be in one of the caller's shops and that shop must be
 * the caller's vendor's: both are named, so a shop id from another vendor finds nothing.
 *   access  { isPlatform, can(ability), shopIds, vendorId }
 */
export function ownProductWhere(access, productId) {
  if (access.isPlatform || !access.can('shops.manage') || !access.shopIds.length) return null
  return { id: String(productId), shopId: { in: access.shopIds }, shop: { vendorId: access.vendorId } }
}

/**
 * Why a shop's rule cannot be set by this caller on this shop, before anything is read.
 *   'banned'    the shop is banned: 403 with the ban sentence
 *   'hidden'    not an owner, or not a shop of theirs: 404, the same as a shop that does not exist
 *   'platform'  a shop of the platform vendor, the house shop or any other: refused with a sentence
 *   null        the caller may set it
 * @param {{ isPlatform: boolean, can(ability: string): boolean, shopIds: string[], bannedShopIds: string[] }} access
 */
export function shopRuleGate(access, shopId, { isHouse = false } = {}) {
  if (access.bannedShopIds.includes(shopId)) return 'banned'
  if (!access.can('shops.manage') || !access.shopIds.includes(shopId)) return 'hidden'
  if (access.isPlatform) return isHouse ? 'house' : 'platform'
  return null
}

// ── One product ──────────────────────────────────────────────────────────────

/** 409 for a product made on the website, before its price body is read; null for a Daraz copy. */
export function siteProductRefusal(product) {
  return product?.master === 'SITE' ? { error: SITE_PRODUCT_PRICE, status: 409 } : null
}

/**
 * The PUT body of the price dialog, read before anything is written.
 *   → { error } or { rule: null (follow the shop) | { mode, value }, typed: a MANUAL save that carries prices }
 */
export function readProductInput(product, input) {
  if (!/^DZ-\d+$/.test(String(product?.sku ?? ''))) return { error: NOT_DARAZ }
  const parsed = parseRule(input?.mode, input?.value)
  if (parsed.error) return { error: parsed.error }
  const rule = parsed.rule ?? null
  return { rule, typed: rule?.mode === 'MANUAL' && (input?.price !== undefined || input?.variants !== undefined) }
}

/**
 * What one product's save writes, from the row as it is inside the save's transaction (its rule columns
 * already hold the new rule).
 *   fresh  { price, salePrice, salePriceStartsAt, salePriceExpiresAt, darazPrice, darazSalePrice, priceRule,
 *            priceRuleValue, variants: [{ id, isActive, price, darazPrice, darazRegularPrice }],
 *            shop: { priceRule, pricePercent, priceAmount } }
 *   → { error }  a typed price that cannot be read: nothing is written, the rule included
 *   → { plan, source, applied, changed }
 *        plan     what to write (planReprice's shape), or null
 *        applied  the price was written from the typed figures or the stored Daraz figures. false: "I set this
 *                 price myself" with no price sent keeps the prices it has, and a rule with no Daraz price stored
 *                 yet waits for the next copy.
 */
export function planProductSave(fresh, input, now = new Date()) {
  const effective = effectiveRule(ruleOfRow(fresh.priceRule, fresh.priceRuleValue), asDefault(shopRuleOfRow(fresh.shop)))
  if (effective.mode === 'MANUAL') {
    const typed = input?.price !== undefined || input?.variants !== undefined
    if (!typed) return { plan: null, source: TYPED_SOURCE, applied: false, changed: false }
    const plan = planManual(fresh, fresh.variants ?? [], input, now)
    if (plan.error) return { error: plan.error }
    return { plan, source: TYPED_SOURCE, applied: true, changed: plan.changed }
  }
  const plan = planReprice(fresh, fresh.variants ?? [], effective, now)
  return { plan, source: RULE_SOURCE, applied: plan !== null, changed: Boolean(plan?.changed) }
}

// ── A shop's rule over its catalog ───────────────────────────────────────────

/**
 * A shop's rule over its products, as the rows of three statements (one per table, however large the shop).
 *   rows   the shop's products with a stored Daraz price, each with its variants (planReprice's input)
 *   rule   { mode: SAME | PERCENT | AMOUNT, value }
 *   newId  () → an id for a price_history row
 * Only products with no rule of their own follow the shop's (previewDefault): a product with its own rule, or a
 * price its seller typed, is not in any of the three lists.
 * → { total: followers with a stored Daraz price, changes: how many of them move,
 *     products: [{ id, price, sale, starts, expires }], variants: [{ id, price }],
 *     history: [{ id, productId, sku, name, oldPrice, newPrice, oldSalePrice, newSalePrice, changePercent }] }
 */
export function shopRuleBatch(rows, rule, { now = new Date(), newId }) {
  const r = previewDefault(rows, asDefault(rule), { now, isLive: () => false })
  const iso = d => (d == null ? null : new Date(d).toISOString())
  const products = [], variants = [], history = []
  for (const { product, plan } of r.planned) {
    products.push({
      id: product.id, price: plan.product.price, sale: plan.product.salePrice,
      starts: iso(plan.product.salePriceStartsAt), expires: iso(plan.product.salePriceExpiresAt),
    })
    for (const v of plan.variants) variants.push({ id: v.id, price: v.price })
    if (plan.history) history.push({ id: newId(), productId: product.id, sku: product.sku ?? '', name: product.name, ...plan.history })
  }
  return { total: r.total, changes: r.changes, products, variants, history }
}

/** A list in pieces of at most `size`, so one statement never carries a whole large shop. */
export function chunks(list, size = 500) {
  const out = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

// ── A new shop ───────────────────────────────────────────────────────────────

/**
 * The rule columns a shop is created with. A seller's shop takes the platform's starting percent of the moment,
 * written on the shop itself, so a later change of that setting moves no existing shop. A shop of the platform
 * vendor takes none: its columns keep their defaults, as before this feature.
 */
export function startColumns(isPlatform, defaultPercent) {
  return isPlatform ? {} : shopRuleColumns(newShopRule(defaultPercent))
}
