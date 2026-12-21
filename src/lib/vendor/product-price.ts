import 'server-only'
import { revalidatePath } from 'next/cache'
import { Prisma } from '@prisma/client'
import { createId } from '@paralleldrive/cuid2'
import { prisma } from '@/lib/prisma'
import type { VendorAccess } from '@/lib/vendor/access'
import { isSaleLive } from '@/lib/sale-status'
import { SHOP_BANNED_VENDOR } from '@/lib/catalog/blacklist'
import { writePlan } from '@/lib/daraz-price'
import { buildState, planReprice } from '@/lib/daraz-price-rules.mjs'
import { newOptionIds, pricedVariants } from '@/lib/vendor/manual-price.mjs'
import { RULE_SOURCE, chunks, ownProductWhere, planProductSave, readProductInput, shopRuleBatch, siteProductRefusal, startColumns } from '@/lib/vendor/price-save.mjs'
import {
  EXAMPLE_PRICES, SELLER_DEFAULT_KEY, asDefault, newShopRule, parseDefaultPercent, parseSellerDefault, ruleWords, shopRuleOfRow, workedExample,
} from '../../../scripts/daraz/shop-rule.mjs'
import { LOCK_BUSY, catalogLockName, waitForShopLock } from '../../../scripts/daraz/shop-lock.mjs'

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
/** The morning copy holds the shop: the save waited a few seconds and gave up, having written nothing. */
export const SHOP_BUSY: Refusal = { error: LOCK_BUSY, status: 409 }
export class ShopBusy extends Error {}

/**
 * Takes the lock a catalog run of this shop holds (scripts/daraz/catalog-lib.mjs withShopLock), for the rest of
 * the transaction. Every price save calls it first, before it reads or writes a price: a run that is copying the
 * shop read its rules before the save, and would write over it. false after a short wait: the caller answers
 * SHOP_BUSY and writes nothing.
 */
export async function lockShop(tx: Tx, shopId: string): Promise<boolean> {
  return waitForShopLock(async () => {
    const rows = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${catalogLockName(shopId)})) AS locked`
    return rows[0]?.locked === true
  })
}

const PRODUCT_SELECT = {
  id: true, name: true, sku: true, shopId: true, master: true,
  price: true, salePrice: true, salePriceStartsAt: true, salePriceExpiresAt: true,
  darazPrice: true, darazSalePrice: true, darazPriceAt: true, priceRule: true, priceRuleValue: true, priceRuleAt: true,
  variants: {
    select: { id: true, title: true, sku: true, isActive: true, price: true, darazPrice: true, darazRegularPrice: true, createdAt: true, attachedAt: true },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.ProductSelect
const OWN_SELECT = {
  ...PRODUCT_SELECT,
  shop: { select: { id: true, name: true, priceRule: true, pricePercent: true, priceAmount: true } },
} satisfies Prisma.ProductSelect

type OwnProduct = Prisma.ProductGetPayload<{ select: typeof OWN_SELECT }>

const liveOf = (p: Pick<OwnProduct, 'price' | 'salePrice' | 'salePriceStartsAt' | 'salePriceExpiresAt'>) =>
  isSaleLive({ price: p.price, salePrice: p.salePrice, salePriceStartsAt: p.salePriceStartsAt, salePriceExpiresAt: p.salePriceExpiresAt })

const rebuildStorefront = () => { try { revalidatePath('/', 'layout') } catch { /* outside a request */ } }

// ── The platform's starting rule ─────────────────────────────────────────────

/** The percent a seller shop created now starts on; 0 (same as Daraz) until an admin sets one. */
export async function getSellerDefault(): Promise<number> {
  const row = await prisma.appSetting.findUnique({ where: { key: SELLER_DEFAULT_KEY } })
  return parseSellerDefault(row?.value)
}

/** The three rule columns of a seller shop created now. */
export async function newShopColumns(isPlatform: boolean): Promise<{ priceRule?: string; pricePercent?: number; priceAmount?: number | null }> {
  return startColumns(isPlatform, isPlatform ? 0 : await getSellerDefault())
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

/** A shop's rule reprices its whole catalog in one transaction (setPriceRule in queries.ts): all of it, or none. */
export const SHOP_RULE_TIMEOUT_MS = 120_000
/** One product's save: the short wait for the shop's lock, then a handful of statements. */
const PRODUCT_SAVE_TIMEOUT_MS = 20_000

/**
 * Applies a shop's rule, inside the transaction that stored it, to the shop's products that have no rule of
 * their own and a stored Daraz price, with a price_history row for each price that moves. The caller
 * (setPriceRule) has checked who is asking, holds the shop's lock (lockShop) and has written the rule on a shop
 * of theirs that is not banned.
 * Three statements per 500 rows, not three per product: a shop of thousands is one read and a few writes.
 */
// The casts below are the columns' own types: Prisma's Float is double precision and its DateTime is timestamp
// (without time zone, holding UTC). A sale date arrives as ISO text ending in Z, which `timestamp` reads as that
// UTC wall time whatever the session's time zone; `timestamptz` would shift it by the session's offset on the way
// into the column. now() is brought to UTC for the same reason.
export async function applyShopRule(tx: Tx, shopId: string, rule: ShopRule, now = new Date()): Promise<Repriced> {
  const rows = await tx.product.findMany({ where: { shopId, darazPrice: { not: null } }, select: PRODUCT_SELECT, orderBy: { name: 'asc' } })
  const batch = shopRuleBatch(rows, rule, { now, newId: createId })
  for (const part of chunks(batch.products)) {
    await tx.$executeRaw`
      UPDATE products p
         SET price = d.price, sale_price = d.sale, sale_price_starts_at = d.starts, sale_price_expires_at = d.expires, updated_at = now() AT TIME ZONE 'UTC'
        FROM jsonb_to_recordset(${JSON.stringify(part)}::jsonb) AS d(id text, price float8, sale float8, starts timestamp, expires timestamp)
       WHERE p.id = d.id AND p.shop_id = ${shopId}`
  }
  for (const part of chunks(batch.variants)) {
    await tx.$executeRaw`
      UPDATE product_variants v SET price = d.price
        FROM jsonb_to_recordset(${JSON.stringify(part)}::jsonb) AS d(id text, price float8), products p
       WHERE v.id = d.id AND p.id = v.product_id AND p.shop_id = ${shopId}`
  }
  for (const part of chunks(batch.history)) {
    await tx.$executeRaw`
      INSERT INTO price_history (id, product_id, sku, name, old_price, new_price, old_sale_price, new_sale_price, change_percent, status, source, created_at, shop_id)
      SELECT d.id, d."productId", d.sku, d.name, d."oldPrice", d."newPrice", d."oldSalePrice", d."newSalePrice", d."changePercent", 'APPLIED', ${RULE_SOURCE}, now() AT TIME ZONE 'UTC', ${shopId}
        FROM jsonb_to_recordset(${JSON.stringify(part)}::jsonb)
          AS d(id text, "productId" text, sku text, name text, "oldPrice" float8, "newPrice" float8, "oldSalePrice" float8, "newSalePrice" float8, "changePercent" float8)`
  }
  return { total: batch.total, changes: batch.changes }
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
  /** The options a seller prices one by one under "I set this price myself"; empty for a product sold at one price.
   *  isNew: Daraz added it after the seller last saved this dialog. */
  options: { id: string; title: string; price: number; darazPrice: number | null; isNew: boolean }[]
  /** How many options Daraz added since the seller last saved a price they typed for this product. */
  newOptions: number
}

/**
 * The seller's own product, or null. Owners only (the ability that sets the shop's rule), and never the
 * platform vendor: its Daraz products are priced from the admin's edit page.
 */
async function ownProduct(access: VendorAccess, productId: string): Promise<(OwnProduct & { shopId: string; shop: NonNullable<OwnProduct['shop']> }) | null> {
  const mine = ownProductWhere(access, productId) as Prisma.ProductWhereInput | null
  if (!mine) return null
  const product = await prisma.product.findFirst({ where: mine, select: OWN_SELECT })
  if (!product || !product.shopId || !product.shop) return null
  return product as OwnProduct & { shopId: string; shop: NonNullable<OwnProduct['shop']> }
}

function stateOf(product: OwnProduct): SellerPriceState {
  const shopRule = shopRuleOfRow(product.shop)
  const s = buildState({ product, variants: product.variants, shopDefault: asDefault(shopRule), saleLive: liveOf(product) })
  const fresh = newOptionIds(product, product.variants) as string[]
  return {
    id: product.id, name: product.name,
    daraz: s.daraz, site: s.site,
    rule: s.rule as SellerPriceState['rule'],
    shopRule: { mode: shopRule.mode as ShopRule['mode'], value: shopRule.value },
    shopRuleWords: ruleWords(shopRule),
    options: (pricedVariants(product.variants) as OwnProduct['variants']).map(v => ({
      id: v.id, title: v.title, price: v.price ?? s.site.visible, darazPrice: v.darazPrice, isNew: fresh.includes(v.id),
    })),
    newOptions: fresh.length,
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
 * that stores one it waits for that copy. One transaction, under the shop's lock, so a catalog run that began
 * before the save cannot write over it; a refused price writes nothing. While a run holds the shop: SHOP_BUSY.
 */
export async function setProductPrice(access: VendorAccess, productId: string, input: ProductPriceInput):
  Promise<{ state: SellerPriceState; applied: boolean } | Refusal | null> {
  const product = await ownProduct(access, productId)
  if (!product) return null
  if (access.bannedShopIds.includes(product.shopId)) return SHOP_BANNED
  const site = siteProductRefusal(product)
  if (site) return site
  const read = readProductInput(product, input) as { rule: { mode: string; value: number } | null } | { error: string }
  if ('error' in read) return { error: read.error, status: 400 }
  const rule = read.rule
  const now = new Date()

  let outcome: { applied: boolean; changed: boolean } | null
  try {
    outcome = await prisma.$transaction(async tx => {
      if (!(await lockShop(tx, product.shopId))) throw new ShopBusy()
      const { count } = await tx.product.updateMany({
        where: { id: productId, shopId: product.shopId, shop: { vendorId: access.vendorId, bannedAt: null } },
        // priceRuleAt: the seller has seen this product's options as they are now (newOptionIds).
        data: { priceRule: rule?.mode ?? null, priceRuleValue: rule ? rule.value : null, priceRuleAt: now },
      })
      if (count === 0) return null
      const fresh = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: OWN_SELECT })
      const save = planProductSave(fresh, input, now) as
        { plan: Plan | null; source: string; applied: boolean; changed: boolean } | { error: string }
      if ('error' in save) throw new Refused(save.error)
      if (save.plan) await writePlan(tx, fresh, save.plan, { shopId: product.shopId, source: save.source })
      return { applied: save.applied, changed: save.changed }
    }, { timeout: PRODUCT_SAVE_TIMEOUT_MS })
  } catch (e) {
    if (e instanceof Refused) return { error: e.message, status: 400 }
    if (e instanceof ShopBusy) return SHOP_BUSY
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
