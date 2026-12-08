import 'server-only'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getDarazControls } from '@/lib/daraz-admin'
import { isSaleLive } from '@/lib/sale-status'
import { getShopScope } from '@/lib/catalog/scope'
import { isHouseProduct } from '@/lib/catalog/shop-state'
import { CONTROL_KEY, parseControls } from '../../scripts/daraz/controls.mjs'
import { effectiveRule, parseDefault, parseRule, ruleOfRow, underMargin } from '../../scripts/daraz/margin.mjs'
import { approveHeldWrite, buildState, itemIdsOf, planReprice, previewDefault, readListing } from './daraz-price-rules.mjs'

// The product edit page's Daraz price card and the shop default margin over Daraz (Settings → Daraz), for the
// house shop's Daraz products only. The figures come from the columns the daily sync fills (daraz_price and
// friends); Check now reads the live listing through a reader the route hands in. The maths is in
// daraz-price-rules.mjs, the rule itself in scripts/daraz/margin.mjs.

export type RuleMode = 'DEFAULT' | 'SAME' | 'AMOUNT' | 'PERCENT' | 'MANUAL'
export type EffectiveMode = 'SAME' | 'AMOUNT' | 'PERCENT' | 'MANUAL'

export interface DarazPriceState {
  eligible: boolean; reason?: string            // not a Daraz product, or another shop's
  daraz: { price: number | null; salePrice: number | null; visible: number | null; checkedAt: string | null }
  site:  { price: number; salePrice: number | null; visible: number }   // visible uses isSaleLive
  variants: { id: string; title: string; sku: string | null; isActive: boolean; darazPrice: number | null; sitePrice: number }[]
  rule: { mode: RuleMode; value: number }
  shopDefault: { mode: 'NONE' | 'AMOUNT' | 'PERCENT'; value: number }
  effective: { mode: EffectiveMode; value: number; own: boolean }
  comparison: { diff: number; percent: number; status: 'same' | 'higher' | 'lower' } | null
  listed: boolean | null                        // set by Check now only; null = not known
  /** The stored price fields as they are, for the edit form to take over after a rule is applied. */
  form: {
    price: number; salePrice: number | null; salePriceStartsAt: string | null; salePriceExpiresAt: string | null
    variants: { id: string; price: number | null }[]
  }
}

export type Failure = { error: string; status: number }

/** Reads the live listing: one /product/item/get `data` per item id, in order. Thrown errors are Daraz's. */
export type ListingReader = (itemIds: string[]) => Promise<unknown[]>

const NOT_DARAZ = 'This product did not come from Daraz'
const OTHER_SHOP = "This product belongs to a seller's shop. Its price follows that shop's own Daraz rule"
const HISTORY_SOURCE = 'margin-rule'
const HELD_SUPERSEDED = 'SUPERSEDED'
const BULK_TIMEOUT_MS = 120_000

const PRODUCT_SELECT = {
  id: true, name: true, sku: true, shopId: true,
  price: true, salePrice: true, salePriceStartsAt: true, salePriceExpiresAt: true,
  darazPrice: true, darazSalePrice: true, darazPriceAt: true, priceRule: true, priceRuleValue: true,
  variants: {
    select: { id: true, title: true, sku: true, isActive: true, price: true, darazPrice: true, darazRegularPrice: true, darazItemId: true, darazSkuId: true },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.ProductSelect

type PriceProduct = Prisma.ProductGetPayload<{ select: typeof PRODUCT_SELECT }>
type Tx = Prisma.TransactionClient
type Plan = NonNullable<ReturnType<typeof planReprice>>
type ShopDefault = DarazPriceState['shopDefault']

async function shopDefault(): Promise<ShopDefault> {
  const c = await getDarazControls()
  return { mode: c.marginMode as ShopDefault['mode'], value: Number(c.marginValue) || 0 }
}

/** The product, or why the card does not apply to it. */
async function loadProduct(id: string): Promise<{ product: PriceProduct; reason: string | null } | Failure> {
  const product = await prisma.product.findUnique({ where: { id }, select: PRODUCT_SELECT })
  if (!product) return { error: 'Product not found', status: 404 }
  if (!/^DZ-\d+$/.test(product.sku ?? '')) return { product, reason: NOT_DARAZ }
  if (!isHouseProduct(await getShopScope(), product.shopId)) return { product, reason: OTHER_SHOP }
  return { product, reason: null }
}

function stateOf(product: PriceProduct, defaults: ShopDefault, listed: boolean | null = null, reason: string | null = null): DarazPriceState {
  const state = buildState({
    product, variants: product.variants, shopDefault: defaults, listed,
    saleLive: isSaleLive({ price: product.price, salePrice: product.salePrice, salePriceStartsAt: product.salePriceStartsAt, salePriceExpiresAt: product.salePriceExpiresAt }),
  }) as DarazPriceState
  return reason ? { ...state, eligible: false, reason } : state
}

const effectiveOf = (p: { priceRule: string | null; priceRuleValue: number | null }, defaults: ShopDefault) =>
  effectiveRule(ruleOfRow(p.priceRule, p.priceRuleValue), defaults)

/**
 * Writes one product's plan: prices, the variants that move, and a price_history row when the price moved.
 * House rows carry no shop id, as the daily sync writes them; a seller's product names its shop
 * (src/lib/vendor/product-price.ts), as the catalog job does for it.
 */
export async function writePlan(
  tx: Tx, product: { id: string; sku: string | null; name: string }, plan: Plan,
  { shopId = null, source = HISTORY_SOURCE }: { shopId?: string | null; source?: string } = {},
) {
  if (!plan.changed) return
  await tx.product.update({ where: { id: product.id }, data: plan.product })
  for (const v of plan.variants) await tx.productVariant.update({ where: { id: v.id }, data: { price: v.price } })
  if (plan.history) {
    await tx.priceHistory.create({
      data: {
        productId: product.id, sku: product.sku ?? '', name: product.name, ...plan.history,
        status: 'APPLIED', source, shopId,
      },
    })
  }
}

const sameRule = (a: { mode: string; value: number }, b: { mode: string; value: number }) => a.mode === b.mode && a.value === b.value

/** The house shop's waiting (HELD) price moves of these SKUs stop waiting: the rule they were worked out under
 *  has changed. The next sync holds the move again at the new figure if it is still a large one. */
async function supersedeHeld(tx: Tx, skus: string[]) {
  if (!skus.length) return
  const { houseShopId } = await getShopScope()
  await tx.priceHistory.updateMany({
    where: { status: 'HELD', sku: { in: skus }, OR: [{ shopId: null }, ...(houseShopId ? [{ shopId: houseShopId }] : [])] },
    data: { status: HELD_SUPERSEDED },
  })
}

/** GET: the card's state. A product the card does not apply to answers eligible: false with the reason. */
export async function getDarazPriceState(id: string): Promise<{ state: DarazPriceState } | Failure> {
  const loaded = await loadProduct(id)
  if ('error' in loaded) return loaded
  return { state: stateOf(loaded.product, await shopDefault(), null, loaded.reason) }
}

/**
 * PUT: saves the product's rule ({ mode, value }, mode DEFAULT clears it) and, when a Daraz price is stored and the
 * effective rule is not MANUAL, reprices the product and its variants at once, in the same transaction.
 * applied: the prices were set from the stored Daraz figures (true even when they already matched); false when
 * the rule waits for the next sync or Check now, or is MANUAL.
 */
export async function savePriceRule(id: string, mode: unknown, value: unknown): Promise<{ state: DarazPriceState; applied: boolean } | Failure> {
  const parsed = parseRule(mode, value)
  if ('error' in parsed) return { error: String(parsed.error), status: 400 }
  const loaded = await loadProduct(id)
  if ('error' in loaded) return loaded
  if (loaded.reason) return { error: loaded.reason, status: 400 }
  const defaults = await shopDefault()
  const rule = parsed.rule as { mode: string; value: number } | null

  const applied = await prisma.$transaction(async tx => {
    await tx.product.update({ where: { id }, data: { priceRule: rule?.mode ?? null, priceRuleValue: rule ? rule.value : null } })
    const fresh = await tx.product.findUniqueOrThrow({ where: { id }, select: PRODUCT_SELECT })
    const effective = effectiveOf(fresh, defaults)
    // A price the sync is holding was worked out under the old rule: it is no longer the one to approve.
    if (!sameRule(effectiveOf(loaded.product, defaults), effective) && fresh.sku) await supersedeHeld(tx, [fresh.sku])
    const plan = planReprice(fresh, fresh.variants, effective)
    if (plan) await writePlan(tx, fresh, plan)
    return plan !== null
  })

  const after = await loadProduct(id)
  if ('error' in after) return after
  return { state: stateOf(after.product, defaults), applied }
}

/**
 * POST check: reads the live listing (the product's item and each distinct item of its variants), stores Daraz's
 * prices with daraz_price_at = now, then applies the effective rule as PUT does. listed: false when Daraz has no
 * active SKU for it; the stored figures are then left as they are. A reader error is Daraz's: 502.
 */
export async function checkDarazPrice(id: string, read: ListingReader): Promise<{ state: DarazPriceState; applied: boolean } | Failure> {
  const loaded = await loadProduct(id)
  if ('error' in loaded) return loaded
  if (loaded.reason) return { error: loaded.reason, status: 400 }
  const { product } = loaded

  let items: unknown[]
  try {
    items = await read(itemIdsOf(product, product.variants))
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), status: 502 }
  }
  const listing = readListing(items, product.variants, new Date())
  const defaults = await shopDefault()
  if (!listing.listed) return { state: stateOf(product, defaults, false), applied: false }

  const applied = await prisma.$transaction(async tx => {
    await tx.product.update({ where: { id }, data: { darazPrice: listing.price, darazSalePrice: listing.salePrice, darazPriceAt: new Date() } })
    for (const v of listing.variants) await tx.productVariant.update({ where: { id: v.id }, data: { darazPrice: v.darazPrice, darazRegularPrice: v.darazRegularPrice } })
    const fresh = await tx.product.findUniqueOrThrow({ where: { id }, select: PRODUCT_SELECT })
    // The figures were read from Daraz a moment ago: a sale they carry is live there now.
    const plan = planReprice(fresh, fresh.variants, effectiveOf(fresh, defaults), new Date(), { fresh: true })
    if (plan) await writePlan(tx, fresh, plan)
    return plan !== null
  })

  const after = await loadProduct(id)
  if ('error' in after) return after
  return { state: stateOf(after.product, defaults, true), applied }
}

/** The house shop's Daraz products with a stored Daraz price; previewDefault keeps those with no own rule. */
async function storedDarazProducts(db: Tx): Promise<PriceProduct[]> {
  const { houseShopId } = await getShopScope()
  const rows = await db.product.findMany({
    where: {
      sku: { startsWith: 'DZ-' }, darazPrice: { not: null },
      OR: [{ shopId: null }, ...(houseShopId ? [{ shopId: houseShopId }] : [])],
    },
    select: PRODUCT_SELECT,
    orderBy: { name: 'asc' },
  })
  return rows.filter(p => /^DZ-\d+$/.test(p.sku ?? ''))
}

const liveOf = (p: PriceProduct) =>
  isSaleLive({ price: p.price, salePrice: p.salePrice, salePriceStartsAt: p.salePriceStartsAt, salePriceExpiresAt: p.salePriceExpiresAt })

export interface MarginPreview { total: number; changes: number; examples: { name: string; old: number; new: number | null }[] }

/**
 * POST margin: { mode, value, preview }. preview: how many of the default's followers (no own rule, a stored
 * Daraz price) change, with examples. Otherwise saves marginMode / marginValue into the controls JSON (read,
 * merge, write: every other key stays as saved) and reprices the followers, one transaction with history rows.
 */
export async function setShopMargin(mode: unknown, value: unknown, preview: boolean): Promise<MarginPreview | { total: number; changes: number } | Failure> {
  const parsed = parseDefault(mode, value)
  if ('error' in parsed) return { error: String(parsed.error), status: 400 }
  const margin = { mode: parsed.mode as ShopDefault['mode'], value: Number(parsed.value) || 0 }
  const now = new Date()

  if (preview) {
    const r = previewDefault(await storedDarazProducts(prisma), margin, { now, isLive: liveOf })
    return { total: r.total, changes: r.changes, examples: r.examples }
  }

  return prisma.$transaction(async tx => {
    const row = await tx.appSetting.findUnique({ where: { key: CONTROL_KEY } })
    let saved: Record<string, unknown> = {}
    try {
      const raw = row?.value ? JSON.parse(row.value) : {}
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) saved = raw
    } catch { saved = {} }
    const before = parseControls(row?.value)
    const value = JSON.stringify({ ...saved, marginMode: margin.mode, marginValue: margin.value })
    await tx.appSetting.upsert({ where: { key: CONTROL_KEY }, create: { key: CONTROL_KEY, value }, update: { value } })

    // Prices the sync is holding for the default's followers were worked out under the old default.
    if (!sameRule(effectiveRule(null, { mode: before.marginMode, value: before.marginValue }), effectiveRule(null, margin))) {
      const { houseShopId } = await getShopScope()
      const rows = await tx.product.findMany({
        where: { sku: { startsWith: 'DZ-' }, OR: [{ shopId: null }, ...(houseShopId ? [{ shopId: houseShopId }] : [])] },
        select: { sku: true, priceRule: true, priceRuleValue: true },
      })
      await supersedeHeld(tx, rows.filter(p => ruleOfRow(p.priceRule, p.priceRuleValue) == null).map(p => p.sku ?? '').filter(Boolean))
    }

    // Read inside the transaction, so a rule saved a moment ago is seen.
    const r = previewDefault(await storedDarazProducts(tx), margin, { now, isLive: liveOf })
    for (const { product, plan } of r.planned) await writePlan(tx, product as PriceProduct, plan)
    return { total: r.total, changes: r.changes }
  }, { timeout: BULK_TIMEOUT_MS })
}

/**
 * Approving a held price move (Daraz page). → { error, status } when it must not be applied, else the product
 * fields to write. A house Daraz product's stored Daraz figures are cleared with it (approveHeldWrite says why).
 */
export async function heldApproval(product: { sku: string | null; priceRule: string | null; priceRuleValue: number | null }, row: { newPrice: number; newSalePrice: number | null }) {
  return approveHeldWrite(product, row, effectiveOf(product, await shopDefault()))
}

/** Whether a product's effective rule is a margin over Daraz (push-price refuses those: pushing would cancel it). */
export async function productUnderMargin(p: { priceRule: string | null; priceRuleValue: number | null }): Promise<boolean> {
  return underMargin(effectiveOf(p, await shopDefault()))
}
