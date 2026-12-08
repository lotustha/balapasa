import 'server-only'
import { revalidatePath } from 'next/cache'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { VendorAccess } from '@/lib/vendor/access'
import { isSaleLive } from '@/lib/sale-status'
import { SHOP_BANNED_VENDOR } from '@/lib/catalog/blacklist'
import { writePlan } from '@/lib/daraz-price'
import { buildState, planReprice, previewDefault } from '@/lib/daraz-price-rules.mjs'
import { planManual, pricedVariants } from '@/lib/vendor/manual-price.mjs'
import { effectiveRule, parseRule, ruleOfRow } from '../../../scripts/daraz/margin.mjs'
import {
  EXAMPLE_PRICES, SELLER_DEFAULT_KEY, asDefault, newShopRule, parseDefaultPercent, parseSellerDefault, ruleWords, shopRuleColumns,
  shopRuleOfRow, workedExample,
} from '../../../scripts/daraz/shop-rule.mjs'

// A seller's prices against Daraz: the platform's starting rule for new shops, a shop's rule applied to its
// products, and one product's own rule or own price. The arithmetic is scripts/daraz/margin.mjs, the same the
// catalog job applies, and the figures are the Daraz prices that job stores (products.daraz_price and friends),
// so a rule saved here is applied at once without asking Daraz, and the next copy writes the same prices.
//
// Every function that acts for a seller takes the caller's VendorAccess and names the vendor in its WHERE.

export type Refusal = { error: string; status?: number }
type Tx = Prisma.TransactionClient
type Plan = NonNullable<ReturnType<typeof planReprice>>
export type ShopRule = { mode: 'SAME' | 'PERCENT' | 'AMOUNT'; value: number }
export type ProductRuleMode = 'DEFAULT' | 'SAME' | 'AMOUNT' | 'PERCENT' | 'MANUAL'

const SHOP_BANNED: Refusal = { error: SHOP_BANNED_VENDOR, status: 403 }
const NOT_DARAZ: Refusal = { error: 'This product was not copied from Daraz, so it has no Daraz price to follow.' }
/** price_history.source of a price the seller typed; a rule applied from stored figures is 'margin-rule'. */
const TYPED_SOURCE = 'seller-price'

const PRODUCT_SELECT = {
  id: true, name: true, sku: true, shopId: true,
  price: true, salePrice: true, salePriceStartsAt: true, salePriceExpiresAt: true,
  darazPrice: true, darazSalePrice: true, darazPriceAt: true, priceRule: true, priceRuleValue: true,
  variants: {
    select: { id: true, title: true, sku: true, isActive: true, price: true, darazPrice: true },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.ProductSelect
const OWN_SELECT = {
  ...PRODUCT_SELECT,
  shop: { select: { id: true, name: true, priceRule: true, pricePercent: true, priceAmount: true } },
} satisfies Prisma.ProductSelect

type PriceProduct = Prisma.ProductGetPayload<{ select: typeof PRODUCT_SELECT }>
type OwnProduct = Prisma.ProductGetPayload<{ select: typeof OWN_SELECT }>

const liveOf = (p: Pick<PriceProduct, 'price' | 'salePrice' | 'salePriceStartsAt' | 'salePriceExpiresAt'>) =>
  isSaleLive({ price: p.price, salePrice: p.salePrice, salePriceStartsAt: p.salePriceStartsAt, salePriceExpiresAt: p.salePriceExpiresAt })

const rebuildStorefront = () => { try { revalidatePath('/', 'layout') } catch { /* outside a request */ } }

// ── The platform's starting rule ─────────────────────────────────────────────

/** The percent a seller shop created now starts on; 0 (same as Daraz) until an admin sets one. */
export async function getSellerDefault(): Promise<number> {
  const row = await prisma.appSetting.findUnique({ where: { key: SELLER_DEFAULT_KEY } })
  return parseSellerDefault(row?.value)
}

/** The three rule columns of a seller shop created now. */
export async function newShopColumns(): Promise<{ priceRule: string; pricePercent: number; priceAmount: number | null }> {
  return shopRuleColumns(newShopRule(await getSellerDefault()))
}

export interface SellerDefaultView {
  percent: number
  words: string
  shops: { id: string; name: string; vendorId: string; vendorName: string; catalogSync: boolean; rule: string; example: string; ownRules: number }[]
}

/** The admin's view: the starting rule, and every seller shop's rule in words with how many products have their own. */
export async function sellerDefaultView(): Promise<SellerDefaultView> {
  const [percent, shops] = await Promise.all([
    getSellerDefault(),
    prisma.shop.findMany({
      where: { status: { not: 'ARCHIVED' }, vendor: { isPlatform: false } },
      select: { id: true, name: true, catalogSync: true, priceRule: true, pricePercent: true, priceAmount: true, vendor: { select: { id: true, name: true } } },
      orderBy: [{ vendor: { name: 'asc' } }, { name: 'asc' }, { id: 'asc' }],
    }),
  ])
  const own = shops.length ? await prisma.product.groupBy({
    by: ['shopId'], where: { shopId: { in: shops.map(s => s.id) }, priceRule: { not: null } }, _count: true,
  }) : []
  return {
    percent,
    words: ruleWords(newShopRule(percent)),
    shops: shops.map(s => {
      const rule = shopRuleOfRow(s)
      return {
        id: s.id, name: s.name, vendorId: s.vendor.id, vendorName: s.vendor.name, catalogSync: s.catalogSync,
        rule: ruleWords(rule), example: workedExample(rule, EXAMPLE_PRICES[0], 'here'),
        ownRules: own.find(o => o.shopId === s.id)?._count ?? 0,
      }
    }),
  }
}

/**
 * Saves the starting rule. It is read when a shop is created and at no other time, so saving it changes no
 * shop and no price: a shop that exists keeps the rule it has.
 */
export async function saveSellerDefault(raw: unknown): Promise<{ percent: number } | Refusal> {
  const parsed = parseDefaultPercent(raw) as { percent: number; value: string } | { error: string }
  if ('error' in parsed) return { error: parsed.error, status: 400 }
  await prisma.appSetting.upsert({
    where: { key: SELLER_DEFAULT_KEY }, create: { key: SELLER_DEFAULT_KEY, value: parsed.value }, update: { value: parsed.value },
  })
  return { percent: parsed.percent }
}

// ── A shop's rule ────────────────────────────────────────────────────────────

/** How many products follow the shop's rule and have a stored Daraz price, and how many of them changed price. */
export interface Repriced { total: number; changes: number }

/** A shop's rule may reprice its whole catalog in one transaction (setPriceRule in queries.ts). */
export const SHOP_RULE_TIMEOUT_MS = 120_000

/**
 * Applies a shop's rule, inside the transaction that stored it, to the shop's products that have no rule of
 * their own and a stored Daraz price, with a price_history row for each price that moves. The caller
 * (setPriceRule) has checked who is asking and has written the rule on a shop of theirs that is not banned.
 */
export async function applyShopRule(tx: Tx, shopId: string, rule: ShopRule, now = new Date()): Promise<Repriced> {
  const rows = await tx.product.findMany({ where: { shopId, darazPrice: { not: null } }, select: PRODUCT_SELECT, orderBy: { name: 'asc' } })
  const r = previewDefault(rows, asDefault(rule), { now, isLive: liveOf })
  for (const { product, plan } of r.planned) await writePlan(tx, product as PriceProduct, plan, { shopId })
  return { total: r.total, changes: r.changes }
}

// ── One product ──────────────────────────────────────────────────────────────

export interface SellerPriceState {
  id: string; name: string
  daraz: { price: number | null; salePrice: number | null; visible: number | null; checkedAt: string | null }
  site: { price: number; salePrice: number | null; visible: number }
  /** The product's own rule; DEFAULT = it follows the shop's. */
  rule: { mode: ProductRuleMode; value: number }
  shopRule: ShopRule
  shopRuleWords: string
  /** The options a seller prices one by one under "I set this price myself"; empty for a product sold at one price. */
  options: { id: string; title: string; price: number; darazPrice: number | null }[]
}

/**
 * The seller's own product, or null. Owners only (the ability that sets the shop's rule), and never the
 * platform vendor: its Daraz products are priced from the admin's edit page.
 */
async function ownProduct(access: VendorAccess, productId: string): Promise<(OwnProduct & { shopId: string; shop: NonNullable<OwnProduct['shop']> }) | null> {
  if (access.isPlatform || !access.can('shops.manage') || !access.shopIds.length) return null
  const product = await prisma.product.findFirst({
    where: { id: productId, shopId: { in: access.shopIds }, shop: { vendorId: access.vendorId } }, select: OWN_SELECT,
  })
  if (!product || !product.shopId || !product.shop) return null
  return product as OwnProduct & { shopId: string; shop: NonNullable<OwnProduct['shop']> }
}

function stateOf(product: OwnProduct): SellerPriceState {
  const shopRule = shopRuleOfRow(product.shop)
  const s = buildState({ product, variants: product.variants, shopDefault: asDefault(shopRule), saleLive: liveOf(product) })
  return {
    id: product.id, name: product.name,
    daraz: s.daraz, site: s.site,
    rule: s.rule as SellerPriceState['rule'],
    shopRule: { mode: shopRule.mode as ShopRule['mode'], value: shopRule.value },
    shopRuleWords: ruleWords(shopRule),
    options: (pricedVariants(product.variants) as OwnProduct['variants']).map(v => ({
      id: v.id, title: v.title, price: v.price ?? s.site.visible, darazPrice: v.darazPrice,
    })),
  }
}

/** GET: what the price dialog shows. */
export async function getProductPrice(access: VendorAccess, productId: string): Promise<SellerPriceState | null> {
  const product = await ownProduct(access, productId)
  return product ? stateOf(product) : null
}

export interface ProductPriceInput { mode?: unknown; value?: unknown; price?: unknown; variants?: unknown }

class Refused extends Error {}

/**
 * PUT: the product's own rule.
 *   DEFAULT  follow the shop's rule again        SAME / AMOUNT / PERCENT  its own rule over Daraz
 *   MANUAL   "I set this price myself": the catalog job leaves its prices alone. With `price` (or `variants` for a
 *            product whose options have their own prices) the typed prices are written; without, the prices it
 *            has now are kept.
 * A rule over Daraz is applied at once when a Daraz price is stored (applied: true); before the first copy
 * that stores one it waits for that copy. One transaction; a refused price writes nothing.
 */
export async function setProductPrice(access: VendorAccess, productId: string, input: ProductPriceInput):
  Promise<{ state: SellerPriceState; applied: boolean } | Refusal | null> {
  const product = await ownProduct(access, productId)
  if (!product) return null
  if (access.bannedShopIds.includes(product.shopId)) return SHOP_BANNED
  if (!/^DZ-\d+$/.test(product.sku ?? '')) return NOT_DARAZ
  const parsed = parseRule(input.mode, input.value) as { rule: { mode: string; value: number } | null } | { error: string }
  if ('error' in parsed) return { error: parsed.error, status: 400 }
  const rule = parsed.rule
  const typed = rule?.mode === 'MANUAL' && (input.price !== undefined || input.variants !== undefined)
  const now = new Date()

  let outcome: { applied: boolean; changed: boolean } | null
  try {
    outcome = await prisma.$transaction(async tx => {
      const { count } = await tx.product.updateMany({
        where: { id: productId, shopId: product.shopId, shop: { vendorId: access.vendorId, bannedAt: null } },
        data: { priceRule: rule?.mode ?? null, priceRuleValue: rule ? rule.value : null },
      })
      if (count === 0) return null
      const fresh = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: OWN_SELECT })
      const effective = effectiveRule(ruleOfRow(fresh.priceRule, fresh.priceRuleValue), asDefault(shopRuleOfRow(fresh.shop)))
      if (effective.mode === 'MANUAL') {
        if (!typed) return { applied: false, changed: false }
        const plan = planManual(fresh, fresh.variants, input, now) as Plan | { error: string }
        if ('error' in plan) throw new Refused(plan.error)
        await writePlan(tx, fresh, plan, { shopId: product.shopId, source: TYPED_SOURCE })
        return { applied: true, changed: plan.changed }
      }
      const plan = planReprice(fresh, fresh.variants, effective, now)
      if (plan) await writePlan(tx, fresh, plan, { shopId: product.shopId })
      return { applied: plan !== null, changed: Boolean(plan?.changed) }
    })
  } catch (e) {
    if (e instanceof Refused) return { error: e.message, status: 400 }
    throw e
  }
  if (!outcome) {
    const banned = await prisma.shop.count({ where: { id: product.shopId, vendorId: access.vendorId, bannedAt: { not: null } } })
    return banned > 0 ? SHOP_BANNED : null
  }
  if (outcome.changed) rebuildStorefront()
  const after = await ownProduct(access, productId)
  return after ? { state: stateOf(after), applied: outcome.applied } : null
}
