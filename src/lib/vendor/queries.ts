// Every read and write of vendor data made on behalf of a vendor login. Each function takes the
// caller's VendorAccess first and builds its WHERE from it: nothing here fetches a shop, order or
// run by id alone, so a route cannot reach another vendor's rows by guessing an id.
//
// Functions return null (or an empty list) when the caller may not do the thing. Routes turn that
// into 403/404. The sealed Daraz token column is never selected here.
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { VendorAccess } from '@/lib/vendor/access'
import type { FeatureKey } from '@/lib/vendor/features'
import { shopFeatures } from '@/lib/vendor/features-store'
import { shopNameProblem, shopSlug } from '@/lib/vendor/slug'
import { revalidatePath } from 'next/cache'
import { isStale, shopState, whySelling, type ClosedReason } from '@/lib/catalog/shop-state'
import { NEPAL_PROVINCES } from '@/data/nepal-addresses'
import { parseTerms } from '@/lib/vendor-orders/delivery-terms'
import { getSellingSettings, loadRates } from '@/lib/vendor-orders/settings'
import { openOrderCount } from '@/lib/vendor-orders/actions'
import { OPEN_ORDERS_FIRST, PICKUP_NEEDED, PLATFORM_SELLS_ITSELF, readyToSell } from '@/lib/vendor/topup-rules'
import { getCredit } from '@/lib/vendor/credit'
import { BLOCK_MATCH_SQL, IDENTITY_REFUSAL_ACCOUNT, SHOP_BANNED_VENDOR, identitiesOf } from '@/lib/catalog/blacklist'
import { isIdentityBlocked } from '@/lib/catalog/blacklist-store'
import { cleanAppearance, shopAccentHex, shopTemplate, shopThemeNamed, type ShopTemplate, type ShopTheme } from '@/lib/catalog/shop-look'
import { ordersToday as websiteOrdersTodayByShop } from '@/lib/catalog/shop-day'
import { videoSummary } from '@/lib/video/rules.mjs'
import { HOUSE_SHOP_SLUG, parsePercent } from '../../../scripts/daraz/catalog-rules.mjs'
import { ruleOfRow } from '../../../scripts/daraz/margin.mjs'
import { parseShopRule, ruleWords, shopRuleColumns, shopRuleOfRow } from '../../../scripts/daraz/shop-rule.mjs'
import { SHOP_BUSY, SHOP_RULE_TIMEOUT_MS, ShopBusy, applyShopRule, lockShop, newShopColumns, type Repriced, type ShopRule } from '@/lib/vendor/product-price'
import { HOUSE_SHOP_RULE, PLATFORM_SHOP_RULE, SAVE_TOO_SLOW, isTimeout, shopRuleGate } from '@/lib/vendor/price-save.mjs'
import { newOptionIds } from '@/lib/vendor/manual-price.mjs'
import { hasPendingEdit, sellerProductState } from '@/lib/vendor/product-edit'
import { cancelBookingsFor } from '@/lib/vendor-orders/sponsored'
import {
  DONE_WORDS, ageText, copyLine, markColumn, pageWithin, printKind, printState, sayStale, unprintedWhere,
  type PrintOrder, type PrintShop, type PrintState,
} from '@/lib/vendor/print-rules'

const PAGE_SIZE = 25

/** A refusal with its own status. Routes answer `status ?? 400`. */
export type Refusal = { error: string; status?: number }
/**
 * The answer to any write on a banned shop. Each write also carries the ban in its WHERE, so a ban
 * placed after the caller's access was read still stops it: no row updated means this answer.
 */
const SHOP_BANNED: Refusal = { error: SHOP_BANNED_VENDOR, status: 403 }

/** Whether this shop of the caller's vendor is banned now (read again after a write found no row). */
async function bannedNow(access: VendorAccess, shopId: string): Promise<boolean> {
  return (await prisma.shop.count({ where: { id: shopId, vendorId: access.vendorId, bannedAt: { not: null } } })) > 0
}
/** Words in a Daraz status that mean the order needs no more work. Same list as the admin Daraz page. */
export const CLOSED_WORDS = ['cancel', 'returned', 'failed', 'delivered', 'lost', 'damaged', 'shipped_back']
const closedFilter = (): Prisma.MarketplaceOrderWhereInput[] =>
  CLOSED_WORDS.map(word => ({ status: { contains: word, mode: 'insensitive' as const } }))

const connectionSelect = {
  status: true, accountName: true, sellerId: true, lastSyncAt: true, connectedAt: true, expiresAt: true,
} satisfies Prisma.DarazConnectionSelect

const shopSelect = {
  id: true, name: true, slug: true, logo: true, pickupAddress: true, phone: true, status: true, createdAt: true,
  // The shop's catalog on the storefront. Shown here, written only by admin routes and the catalog
  // job (the price rule alone is the owner's, through setPriceRule). The stored product_count is
  // not read: the ranking refresh writes it, and until that runs it says 0 for every shop.
  listed: true, publicSince: true, catalogSync: true, pricePercent: true, tier: true, dailyOrderLimit: true, featured: true,
  // The rest of the shop's price rule (scripts/daraz/shop-rule.mjs reads the three together).
  priceRule: true, priceAmount: true,
  catalogSyncedAt: true, catalogStatus: true, catalogNote: true, bannedAt: true,
  // Selling on the website: written by setSelling, startSelling and stopSelling only.
  pickupDistrict: true, deliveryLocal: true, deliveryElsewhere: true, freeDeliveryOver: true, deliversTo: true,
  deliveryExcluded: true, sellingSince: true,
  connection: { select: connectionSelect },
} satisfies Prisma.ShopSelect

/** A shop's active ban as the vendor sees it: the card's line, the last review and its answer. */
export interface VendorShopBan {
  banId: string; reason: string; vendorNote: string | null; since: Date
  reviewRequestedAt: Date | null; reviewAnswer: string | null; reviewAnsweredAt: Date | null
}

type ShopBanRow = {
  id: string; reason: string; vendorNote: string | null; createdAt: Date
  reviewRequestedAt: Date | null; reviewAnswer: string | null; reviewAnsweredAt: Date | null
}
function banOf(b: ShopBanRow | undefined): VendorShopBan | null {
  if (!b) return null
  return {
    banId: b.id, reason: b.reason, vendorNote: b.vendorNote, since: b.createdAt,
    reviewRequestedAt: b.reviewRequestedAt, reviewAnswer: b.reviewAnswer, reviewAnsweredAt: b.reviewAnsweredAt,
  }
}

type ShopRow = Prisma.ShopGetPayload<{ select: typeof shopSelect }>

export type VendorShop = ShopRow & {
  ordersToday: number
  ordersOpen: number
  /** Products of this shop on the website, hidden ones included. Counted live. */
  products: number
  /** Of those, the ones Bala Pasa has blocked. Counted live. */
  blocked: number
  /** The shop's active ban (its own, or from a seller ban), or null. */
  ban: VendorShopBan | null
  /** Website orders counted against the shop's daily limit today (Nepal day). */
  websiteOrdersToday: number
  /** No good catalog copy for 3 days (never for the platform's shops): held back from lists. */
  catalogStale: boolean
  /** The platform's shop that owns the website's own catalog. */
  isHouse: boolean
  /** The shop's price rule against Daraz, read from its three columns: Same as Daraz, a percent, or rupees. */
  rule: ShopRule
  abilities: { edit: boolean; connect: boolean; manage: boolean; syncLog: boolean; products: boolean; priceRule: boolean }
}

const isHouseShop = (access: VendorAccess, shop: { slug: string }) => access.isPlatform && shop.slug === HOUSE_SHOP_SLUG

/** The part of a VendorShop that is decided from the row and the caller alone. */
function shopFacts(access: VendorAccess, s: ShopRow, now: Date) {
  const isHouse = isHouseShop(access, s)
  const rule = shopRuleOfRow(s)
  return {
    isHouse,
    rule: { mode: rule.mode as ShopRule['mode'], value: rule.value },
    catalogStale: isStale({
      status: s.status, listed: s.listed, vendorStatus: access.vendorStatus, isPlatform: access.isPlatform,
      dailyOrderLimit: s.dailyOrderLimit, ordersToday: 0, catalogSyncedAt: s.catalogSyncedAt,
    }, now),
    abilities: {
      edit: access.can('shop.edit', s.id),
      connect: access.can('daraz.connect', s.id),
      // Vendor-wide abilities stand under a shop-only ban: this shop's own controls fold the ban in.
      manage: access.can('shops.manage') && !s.bannedAt,
      syncLog: access.can('synclog.view', s.id),
      products: access.can('catalog.view', s.id),
      // A seller's rule: never on a shop of the platform vendor, the house shop or any other (setPriceRule refuses them).
      priceRule: access.can('shops.manage') && !access.isPlatform && !s.bannedAt,
    },
  }
}

async function withCounts(access: VendorAccess, shops: ShopRow[]): Promise<VendorShop[]> {
  const ids = shops.map(s => s.id)
  const now = new Date()
  const since = new Date(now.getTime() - 86_400_000)
  const [today, open, products, blocked, website, bans] = ids.length ? await Promise.all([
    prisma.marketplaceOrder.groupBy({ by: ['shopId'], where: { shopId: { in: ids }, placedAt: { gte: since } }, _count: true }),
    prisma.marketplaceOrder.groupBy({ by: ['shopId'], where: { shopId: { in: ids }, NOT: closedFilter() }, _count: true }),
    prisma.product.groupBy({ by: ['shopId'], where: { shopId: { in: ids } }, _count: true }),
    prisma.product.groupBy({ by: ['shopId'], where: { shopId: { in: ids }, blockedAt: { not: null } }, _count: true }),
    websiteOrdersTodayByShop(ids, now),
    prisma.shopBan.findMany({ where: { shopId: { in: ids }, liftedAt: null }, select: {
      // What the vendor may read of a shop ban: never the admin's private note.
      id: true, shopId: true, reason: true, vendorNote: true, createdAt: true, reviewRequestedAt: true, reviewAnswer: true, reviewAnsweredAt: true,
    } }),
  ]) : [[], [], [], [], {} as Record<string, number>, []]
  const count = (rows: { shopId: string | null; _count: number }[], id: string) => rows.find(r => r.shopId === id)?._count ?? 0
  return shops.map(s => ({
    ...s,
    ordersToday: count(today, s.id),
    ordersOpen: count(open, s.id),
    products: count(products, s.id),
    blocked: count(blocked, s.id),
    ban: banOf(bans.find(b => b.shopId === s.id)),
    websiteOrdersToday: website[s.id] ?? 0,
    ...shopFacts(access, s, now),
  }))
}

/** The caller's shops (never archived ones), oldest first. */
export async function listShops(access: VendorAccess): Promise<VendorShop[]> {
  const ids = access.shopsWith('orders.view')
  if (!ids.length) return []
  const shops = await prisma.shop.findMany({
    where: { id: { in: ids }, vendorId: access.vendorId }, select: shopSelect, orderBy: { createdAt: 'asc' },
  })
  return withCounts(access, shops)
}

/**
 * One shop of the caller's, with what it can use of the per-shop features (features.ts): read
 * only, a seller never writes a switch. The features are read after the shop is known to be the
 * caller's, so nothing of another seller's shop is asked for. Every shop save answers with this
 * too (updateShop, setPriceRule, setShopStatus, setSelling, startSelling, stopSelling), so those
 * answers carry the features as well.
 */
export async function getShop(access: VendorAccess, shopId: string):
  Promise<(VendorShop & { features: Record<FeatureKey, boolean> }) | null> {
  if (!access.can('orders.view', shopId)) return null
  const shop = await prisma.shop.findFirst({ where: { id: shopId, vendorId: access.vendorId }, select: shopSelect })
  if (!shop) return null
  const [features, [counted]] = await Promise.all([shopFeatures(shop.id), withCounts(access, [shop])])
  if (!features) return null
  return { ...counted, features }
}

/**
 * What a vendor may write on a shop. The catalog fields (pricePercent, listed, catalogSync, tier,
 * dailyOrderLimit, featured) are not here on purpose: createShop and updateShop read these three
 * keys by name and nothing else, so sending one of the others changes nothing. Nor is `logo`: a
 * shop's pictures are written only by saveAppearance, which accepts nothing but the shop's own
 * uploads (an outside address would be loaded by every shopper's browser).
 */
export interface ShopInput { name?: string; phone?: string | null; pickupAddress?: string | null }

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export async function createShop(access: VendorAccess, input: ShopInput): Promise<VendorShop | { error: string } | null> {
  // A seller ban takes shops.manage away; checked by name too, and again under the row lock below.
  if (access.vendorBanned || !access.can('shops.manage')) return null
  const name = clean(input.name, 80)
  const problem = shopNameProblem(name)
  if (problem) return { error: problem }

  // A seller's new shop starts on the platform's rule of the moment (Vendors, "Sellers' prices against Daraz").
  // It is copied onto the shop, so a later change of that setting does not move this shop's prices.
  const startRule = await newShopColumns(access.isPlatform)

  // The slug is checked against the table; a race with another insert is caught by the unique index.
  for (let attempt = 0; attempt < 3; attempt++) {
    const base = shopSlug(name, () => false)
    const existing = new Set((await prisma.shop.findMany({ where: { slug: { startsWith: base.slice(0, 30) } }, select: { slug: true } })).map(s => s.slug))
    try {
      // A create has no WHERE, so the vendor row is locked first: a seller ban committed meanwhile
      // leaves no row, and a ban that comes after waits for this shop and then bans it too.
      const shop = await prisma.$transaction(async tx => {
        const open = await tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok FROM vendors WHERE id = ${access.vendorId} AND banned_at IS NULL FOR UPDATE`
        if (open.length === 0) return null
        return tx.shop.create({
          data: {
            vendorId: access.vendorId, name, slug: shopSlug(name, s => existing.has(s)),
            phone: clean(input.phone, 30) || null, pickupAddress: clean(input.pickupAddress, 500) || null,
            ...startRule,
          },
          select: { id: true },
        })
      })
      if (!shop) return null
      // The creator is an owner, so the new shop is theirs to see without re-resolving access.
      const full = await prisma.shop.findFirstOrThrow({ where: { id: shop.id }, select: shopSelect })
      const facts = shopFacts(access, full, new Date())
      return {
        ...full, ordersToday: 0, ordersOpen: 0, products: 0, blocked: 0, ban: null, websiteOrdersToday: 0, ...facts,
        abilities: { edit: true, connect: true, manage: true, syncLog: true, products: true, priceRule: !access.isPlatform },
      }
    } catch (e) {
      if ((e as { code?: string }).code !== 'P2002') throw e
    }
  }
  return { error: 'Could not create the shop. Try a different name.' }
}

export async function updateShop(access: VendorAccess, shopId: string, input: ShopInput): Promise<VendorShop | Refusal | null> {
  if (access.bannedShopIds.includes(shopId)) return SHOP_BANNED
  if (!access.can('shop.edit', shopId)) return null
  const data: Prisma.ShopUpdateManyMutationInput = {}
  if (input.name !== undefined) {
    const name = clean(input.name, 80)
    const problem = shopNameProblem(name)
    if (problem) return { error: problem }
    data.name = name
  }
  if (input.phone !== undefined) data.phone = clean(input.phone, 30) || null
  if (input.pickupAddress !== undefined) data.pickupAddress = clean(input.pickupAddress, 500) || null
  // A selling shop keeps its pickup details: the write itself refuses to blank them (no row changes).
  const blanking = (input.phone !== undefined && data.phone === null) || (input.pickupAddress !== undefined && data.pickupAddress === null)
  const { count } = await prisma.shop.updateMany({ where: { id: shopId, vendorId: access.vendorId, bannedAt: null, ...(blanking ? { sellingSince: null } : {}) }, data })
  if (count === 0 && await bannedNow(access, shopId)) return SHOP_BANNED
  if (count === 0 && blanking && await prisma.shop.count({ where: { id: shopId, vendorId: access.vendorId, sellingSince: { not: null } } })) {
    return { error: PICKUP_NEEDED }
  }
  return getShop(access, shopId)
}

// ── Appearance ──────────────────────────────────────────────────────────────
// The shop's logo, cover, store page template and colour. Uploads and saves need 'shop.edit'
// (owner and manager, never a packer); a shop of another vendor is not there at all.

const appearanceSelect = { id: true, name: true, slug: true, logo: true, banner: true, pageTemplate: true, accent: true, themePreset: true } satisfies Prisma.ShopSelect

/** The shop's appearance row, or null unless it is the caller's and the caller may edit it. Used by the upload route. */
export async function shopForAppearance(access: VendorAccess, shopId: string) {
  if (!access.can('shop.edit', shopId)) return null
  return prisma.shop.findFirst({ where: { id: shopId, vendorId: access.vendorId, status: { not: 'ARCHIVED' }, bannedAt: null }, select: appearanceSelect })
}

export interface ShopAppearance {
  name: string; slug: string; logo: string | null; banner: string | null
  pageTemplate: ShopTemplate; accent: string | null; accentHex: string; canEdit: boolean
  /** One of the six site presets for this store page; null follows the site's theme. */
  themePreset: ShopTheme | null
}

/**
 * What the Shop appearance screen shows: owners and managers of the shop only ('shop.edit'), as
 * for the save, the upload and the preview. A packer gets "not found", as a shop of another vendor
 * does. `canEdit` stays in the answer for the screen and is true for everyone who gets one.
 */
export async function getAppearance(access: VendorAccess, shopId: string): Promise<ShopAppearance | null> {
  if (!access.can('shop.edit', shopId)) return null
  const shop = await prisma.shop.findFirst({ where: { id: shopId, vendorId: access.vendorId, status: { not: 'ARCHIVED' } }, select: appearanceSelect })
  if (!shop) return null
  return {
    name: shop.name, slug: shop.slug, logo: shop.logo, banner: shop.banner,
    pageTemplate: shopTemplate(shop.pageTemplate), accent: shop.accent, accentHex: shopAccentHex(shop.accent, shop.slug),
    themePreset: shopThemeNamed(shop.themePreset),
    canEdit: access.can('shop.edit', shopId),
  }
}

export const PICTURE_GONE = 'That picture is no longer there. Upload it again.'

/**
 * A seller's save. The body goes through cleanAppearance (only the shop's own uploads, one of the
 * four templates, one of the nine colours); a picture address must still be on disk. The write is
 * scoped to the vendor. No revalidatePath: cached pages pick the change up when they are rebuilt.
 */
export async function saveAppearance(access: VendorAccess, shopId: string, input: unknown, onDisk: (url: string) => Promise<boolean>):
  Promise<ShopAppearance | Refusal | null> {
  if (access.bannedShopIds.includes(shopId)) return SHOP_BANNED
  if (!access.can('shop.edit', shopId)) return null
  const exists = await prisma.shop.findFirst({ where: { id: shopId, vendorId: access.vendorId, status: { not: 'ARCHIVED' } }, select: { id: true } })
  if (!exists) return null
  const cleaned = cleanAppearance(shopId, input)
  if (!cleaned.ok) return { error: cleaned.error }
  for (const url of [cleaned.data.logo, cleaned.data.banner]) {
    if (url && !(await onDisk(url))) return { error: PICTURE_GONE }
  }
  if (Object.keys(cleaned.data).length) {
    const { count } = await prisma.shop.updateMany({ where: { id: shopId, vendorId: access.vendorId, status: { not: 'ARCHIVED' }, bannedAt: null }, data: cleaned.data })
    if (count === 0 && await bannedNow(access, shopId)) return SHOP_BANNED
  }
  return getAppearance(access, shopId)
}

/**
 * The shop's price rule against Daraz: { mode: SAME | PERCENT | AMOUNT, value } (or the older { percent }).
 * Owners only. Never a shop of the platform vendor: the house shop's website prices are managed in Settings,
 * Daraz, and its other shops take no seller's rule. The rule is applied at once to every product of the shop that
 * has no rule of its own and a stored Daraz price (`repriced` counts them); the rest take it at the next copy
 * from Daraz.
 * One transaction, under the shop's lock (lockShop): the rule and every price it moves are saved together or not
 * at all, and a catalog run that began before the save cannot write the old rule's prices over it. While a run
 * holds the shop the answer is SHOP_BUSY; a shop too large to finish in time answers SAVE_TOO_SLOW. Either way
 * nothing was written, so the panel's next read of the shop shows the rule that is really stored.
 */
export async function setPriceRule(access: VendorAccess, shopId: string, raw: { mode?: unknown; value?: unknown; percent?: unknown }):
  Promise<(VendorShop & { repriced: Repriced }) | Refusal | null> {
  if (access.bannedShopIds.includes(shopId)) return SHOP_BANNED
  const shop = await prisma.shop.findFirst({ where: { id: shopId, vendorId: access.vendorId }, select: { slug: true } })
  const gate = shopRuleGate(access, shopId, { isHouse: shop ? isHouseShop(access, shop) : false })
  if (gate === 'banned') return SHOP_BANNED
  if (gate === 'hidden' || !shop) return null
  if (gate === 'house') return { error: HOUSE_SHOP_RULE }
  if (gate === 'platform') return { error: PLATFORM_SHOP_RULE }
  let parsed: { rule: ShopRule } | { error: string }
  if (raw.mode === undefined && raw.percent !== undefined) {
    const p = parsePercent(raw.percent)
    parsed = p.error !== undefined ? { error: p.error } : parseShopRule('PERCENT', p.percent) as { rule: ShopRule } | { error: string }
  } else {
    parsed = parseShopRule(raw.mode, raw.value) as { rule: ShopRule } | { error: string }
  }
  if ('error' in parsed) return { error: parsed.error }
  const rule = parsed.rule
  // One transaction: the shop's lock, the rule on the shop (the write carries the ban), then every price that follows it.
  let repriced: Repriced | null
  try {
    repriced = await prisma.$transaction(async tx => {
      if (!(await lockShop(tx, shopId))) throw new ShopBusy()
      const { count } = await tx.shop.updateMany({ where: { id: shopId, vendorId: access.vendorId, bannedAt: null }, data: shopRuleColumns(rule) })
      return count === 0 ? null : applyShopRule(tx, shopId, rule)
    }, { timeout: SHOP_RULE_TIMEOUT_MS })
  } catch (e) {
    if (e instanceof ShopBusy) return SHOP_BUSY
    // Past its time the transaction is rolled back whole: no rule, no price.
    if (isTimeout(e)) return { error: SAVE_TOO_SLOW, status: 503 }
    throw e
  }
  if (!repriced) return (await bannedNow(access, shopId)) ? SHOP_BANNED : null
  if (repriced.changes > 0) rebuildStorefront()
  const saved = await getShop(access, shopId)
  return saved ? { ...saved, repriced } : null
}

/** Pause or resume copying a shop's Daraz orders. */
export async function setShopStatus(access: VendorAccess, shopId: string, status: 'ACTIVE' | 'PAUSED'): Promise<VendorShop | Refusal | null> {
  if (access.bannedShopIds.includes(shopId)) return SHOP_BANNED
  if (!access.can('shops.manage') || !access.shopIds.includes(shopId)) return null
  const { count } = await prisma.shop.updateMany({ where: { id: shopId, vendorId: access.vendorId, status: { not: 'ARCHIVED' }, bannedAt: null }, data: { status } })
  if (count === 0 && await bannedNow(access, shopId)) return SHOP_BANNED
  return getShop(access, shopId)
}

/**
 * Remove a shop. One that has copied orders or products is archived (hidden, syncs stopped, tokens
 * deleted, history kept); only one with neither is deleted. The platform's own two shops cannot be
 * removed, nor can a banned shop: archiving it would disconnect its Daraz account and free its
 * seller id from the unique index, and deleting it would drop the ban's shop.
 */
export async function removeShop(access: VendorAccess, shopId: string): Promise<{ removed: 'archived' | 'deleted' } | Refusal | null> {
  if (access.bannedShopIds.includes(shopId)) return SHOP_BANNED
  if (!access.can('shops.manage') || !access.shopIds.includes(shopId)) return null
  const shop = await prisma.shop.findFirst({ where: { id: shopId, vendorId: access.vendorId }, select: { id: true, slug: true } })
  if (!shop) return null
  if (access.isPlatform && (shop.slug === 'trendwave' || shop.slug === 'balapasa')) {
    return { error: 'This shop runs the website and cannot be removed' }
  }
  // Website orders in progress are finished or cancelled first, in both branches.
  if (await openOrderCount(shopId) > 0) return { error: OPEN_ORDERS_FIRST, status: 409 }
  const [orders, products, websiteOrders] = await Promise.all([
    prisma.marketplaceOrder.count({ where: { shopId } }),
    prisma.product.count({ where: { shopId } }),
    // A shop that ever sold on the website is archived, never deleted: its orders name it.
    prisma.vendorOrder.count({ where: { shopId } }),
  ])
  if (orders === 0 && products === 0 && websiteOrders === 0) {
    const { count } = await prisma.shop.deleteMany({ where: { id: shopId, vendorId: access.vendorId, bannedAt: null } })
    if (count === 0 && await bannedNow(access, shopId)) return SHOP_BANNED
    if (count > 0) await cancelBookingsFor({ shopId }, access.profileId)
    return { removed: 'deleted' }
  }
  // One interactive transaction: the archive carries the ban in its WHERE and is checked before
  // the connection is touched, and the connection statement checks the ban again by itself.
  const now = new Date()
  const archived = await prisma.$transaction(async tx => {
    const archived = await tx.$executeRaw`UPDATE shops SET status = 'ARCHIVED', selling_since = NULL, updated_at = ${now} WHERE id = ${shopId} AND vendor_id = ${access.vendorId} AND banned_at IS NULL`
    if (archived === 0) return 0
    await tx.$executeRaw`UPDATE daraz_connections SET status = 'DISCONNECTED', tokens_enc = NULL, expires_at = NULL, refresh_expires_at = NULL, updated_at = ${now}
       WHERE shop_id = ${shopId} AND EXISTS (SELECT 1 FROM shops WHERE id = ${shopId} AND banned_at IS NULL)`
    return archived
  })
  if (archived === 0) return (await bannedNow(access, shopId)) ? SHOP_BANNED : null
  // A removed shop never shows again: its bookings are cancelled with their unused days refunded.
  await cancelBookingsFor({ shopId }, access.profileId)
  return { removed: 'archived' }
}

// ── Selling on the website ──────────────────────────────────────────────────
// The shop's pickup and delivery terms (owners and managers: shop.edit), and Start / Stop selling
// (owners only). Never for the platform vendor: its shops sell through the store's own checkout,
// and every function here answers null for it (the routes answer 404).

/** The checkout's district list: an excluded district or a pickup district must be one of them. */
const DISTRICTS: string[] = [...new Set(NEPAL_PROVINCES.flatMap(p => p.districts.map(d => d.name)))].sort((a, b) => a.localeCompare(b))

const sellingSelect = {
  id: true, name: true, status: true, catalogSyncedAt: true, pickupAddress: true, phone: true, pickupDistrict: true,
  deliversTo: true, deliveryLocal: true, deliveryElsewhere: true, freeDeliveryOver: true, deliveryExcluded: true,
  sellingSince: true, dailyOrderLimit: true, listed: true, bannedAt: true,
} satisfies Prisma.ShopSelect

export interface SellingSetup {
  shopId: string; shopName: string
  pickupAddress: string | null; phone: string | null; pickupDistrict: string | null
  deliversTo: string; deliveryLocal: number | null; deliveryElsewhere: number | null; freeDeliveryOver: number | null; excluded: string[]
  sellingSince: Date | null
  ready: { ready: boolean; missing: string[] }
  /** Why a selling shop is closed as busy, for the vendor only: the public never learns which. */
  busy: 'credit' | 'backlog' | null
  /** A selling shop's own state as the store would read it with both switches on: why it is not taking orders, or null. */
  closed: ClosedReason | 'hidden' | null
  canStart: boolean
  /** For Start selling's confirmation (owners only; null for a manager): today's rate and the accept window. */
  rateBps: number | null
  acceptHours: number
  deliveryMaxRs: number
  districts: string[]
}

/** The selling setup screen's facts. */
export async function getSelling(access: VendorAccess, shopId: string): Promise<SellingSetup | null> {
  // Owners and managers; an owner also on a banned shop, so it can still be stopped.
  if (access.isPlatform || !(access.can('shop.edit', shopId) || (access.isOwner && access.shopIds.includes(shopId)))) return null
  const shop = await prisma.shop.findFirst({ where: { id: shopId, vendorId: access.vendorId, status: { not: 'ARCHIVED' } }, select: sellingSelect })
  if (!shop) return null
  const now = new Date()
  const canStart = access.can('shops.manage') && !shop.bannedAt
  const [settings, credit, pending, today, rates] = await Promise.all([
    getSellingSettings(),
    // The credit figure is the owner's; a manager gets readiness without it.
    accountFacts(access.vendorId),
    shop.dailyOrderLimit != null ? prisma.vendorOrder.count({ where: { shopId, stage: 'NEW' } }) : Promise.resolve(0),
    shop.sellingSince ? websiteOrdersTodayByShop([shopId], now) : Promise.resolve({} as Record<string, number>),
    canStart ? loadRates(access.vendorId) : Promise.resolve(null),
  ])
  const creditFacts = credit ? { availablePaisa: credit.availablePaisa, floorPaisa: settings.floorRs * 100 } : null
  const facts = {
    status: shop.status, listed: shop.listed, vendorStatus: access.vendorStatus, isPlatform: false,
    dailyOrderLimit: shop.dailyOrderLimit, ordersToday: 0, catalogSyncedAt: shop.catalogSyncedAt, banned: !!shop.bannedAt,
    selling: !!shop.sellingSince,
    creditShort: !creditFacts || creditFacts.availablePaisa <= creditFacts.floorPaisa,
    backlogFull: shop.dailyOrderLimit != null && pending >= shop.dailyOrderLimit,
  }
  const busy = whySelling(facts)
  // Piece 3's rule with both switches on: the shop's own reasons, whatever the store's switches say.
  const state = shop.sellingSince ? shopState({ ...facts, ordersToday: today[shopId] ?? 0 }, true, now, true) : null
  const closed = !state || state.state === 'open' ? null : state.state === 'hidden' ? 'hidden' : state.reason
  return {
    shopId: shop.id, shopName: shop.name,
    pickupAddress: shop.pickupAddress, phone: shop.phone, pickupDistrict: shop.pickupDistrict,
    deliversTo: shop.deliversTo, deliveryLocal: shop.deliveryLocal, deliveryElsewhere: shop.deliveryElsewhere,
    freeDeliveryOver: shop.freeDeliveryOver, excluded: shop.deliveryExcluded,
    sellingSince: shop.sellingSince,
    ready: readyToSell({ ...shop, isPlatform: false }, creditFacts, now),
    busy,
    closed,
    canStart,
    rateBps: rates ? rates.vendorBps ?? rates.defaultBps : null,
    acceptHours: settings.acceptHours,
    deliveryMaxRs: settings.deliveryMaxRs,
    districts: DISTRICTS,
  }
}

/** Available credit, read without a lock (readiness only: the checkout's hold is the real guard). Null: no account. */
async function accountFacts(vendorId: string): Promise<{ availablePaisa: number } | null> {
  const a = await prisma.vendorCreditAccount.findUnique({ where: { vendorId }, select: { balancePaisa: true, heldPaisa: true } })
  return a ? { availablePaisa: a.balancePaisa - a.heldPaisa } : null
}

const pickupText = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : undefined)

/**
 * The pickup details and delivery terms. The terms are always sent whole (parseTerms); the pickup
 * address, phone and district may be left empty while the shop is not selling, and never blanked
 * while it is (the write carries that in its WHERE).
 */
export async function setSelling(access: VendorAccess, shopId: string, raw: unknown): Promise<VendorShop | Refusal | null> {
  if (access.isPlatform) return null
  if (access.bannedShopIds.includes(shopId)) return SHOP_BANNED
  if (!access.can('shop.edit', shopId)) return null
  if (!raw || typeof raw !== 'object') return { error: 'Fill in the selling setup.' }
  const r = raw as Record<string, unknown>
  const settings = await getSellingSettings()
  const parsed = parseTerms(r, settings.deliveryMaxRs, DISTRICTS)
  if ('error' in parsed) return { error: parsed.error }

  const data: Prisma.ShopUpdateManyMutationInput = {
    deliversTo: parsed.terms.deliversTo, deliveryLocal: parsed.terms.deliveryLocal, deliveryElsewhere: parsed.terms.deliveryElsewhere,
    freeDeliveryOver: parsed.terms.freeDeliveryOver, deliveryExcluded: parsed.terms.excluded,
  }
  const address = pickupText(r.pickupAddress, 500)
  const phone = pickupText(r.phone, 30)
  if (address !== undefined) data.pickupAddress = address || null
  if (phone !== undefined) {
    if (phone && !/^[0-9+\-\s]{7,20}$/.test(phone)) return { error: 'Enter the shop phone number in digits.' }
    data.phone = phone || null
  }
  if (r.pickupDistrict !== undefined) {
    const typed = typeof r.pickupDistrict === 'string' ? r.pickupDistrict.trim().toLowerCase() : ''
    const district = typed ? DISTRICTS.find(d => d.toLowerCase() === typed) : null
    if (typed && !district) return { error: 'Choose the pickup district from the list.' }
    data.pickupDistrict = district ?? null
  }
  const blanking = data.pickupAddress === null || data.phone === null || data.pickupDistrict === null
  const { count } = await prisma.shop.updateMany({
    where: { id: shopId, vendorId: access.vendorId, status: { not: 'ARCHIVED' }, bannedAt: null, ...(blanking ? { sellingSince: null } : {}) },
    data,
  })
  if (count === 0) {
    if (await bannedNow(access, shopId)) return SHOP_BANNED
    if (blanking && await prisma.shop.count({ where: { id: shopId, vendorId: access.vendorId, sellingSince: { not: null } } })) return { error: PICKUP_NEEDED }
    return null
  }
  // A selling shop's terms show on its cached pages ("Delivers in ...").
  if (await prisma.shop.count({ where: { id: shopId, sellingSince: { not: null } } })) rebuildStorefront()
  return getShop(access, shopId)
}

const rebuildStorefront = () => { try { revalidatePath('/', 'layout') } catch { /* outside a request */ } }

/**
 * "Start selling": owners only, never a platform shop, and only when readyToSell says so. Records
 * selling_since once, then rebuilds the cached storefront (the shop's page stops saying ordering
 * has not opened).
 */
export async function startSelling(access: VendorAccess, shopId: string): Promise<VendorShop | Refusal | null> {
  if (access.isPlatform) return { error: PLATFORM_SELLS_ITSELF }
  if (access.bannedShopIds.includes(shopId)) return SHOP_BANNED
  if (!access.can('shops.manage') || !access.shopIds.includes(shopId)) return null
  const shop = await prisma.shop.findFirst({ where: { id: shopId, vendorId: access.vendorId, status: { not: 'ARCHIVED' } }, select: sellingSelect })
  if (!shop) return null
  const [settings, credit] = await Promise.all([getSellingSettings(), getCredit(access)])
  const ready = readyToSell({ ...shop, isPlatform: false }, credit ? { availablePaisa: credit.availablePaisa, floorPaisa: settings.floorRs * 100 } : null, new Date())
  if (!ready.ready) return { error: `Not ready to sell yet. ${ready.missing.join(' ')}` }
  const now = new Date()
  const { count } = await prisma.shop.updateMany({
    where: { id: shopId, vendorId: access.vendorId, status: 'ACTIVE', bannedAt: null, sellingSince: null, vendor: { isPlatform: false, bannedAt: null } },
    data: { sellingSince: now },
  })
  if (count === 0 && await bannedNow(access, shopId)) return SHOP_BANNED
  if (count > 0) rebuildStorefront()
  return getShop(access, shopId)
}

/** "Stop selling": orders already placed must still be fulfilled. Owners only; allowed under a ban. */
export async function stopSelling(access: VendorAccess, shopId: string): Promise<VendorShop | null> {
  if (access.isPlatform || !access.isOwner || !access.shopIds.includes(shopId)) return null
  const { count } = await prisma.shop.updateMany({
    where: { id: shopId, vendorId: access.vendorId, sellingSince: { not: null } }, data: { sellingSince: null },
  })
  if (count > 0) rebuildStorefront()
  return getShop(access, shopId)
}

// ── Products ────────────────────────────────────────────────────────────────
// Read-only: Daraz is the master. The select is explicit and never holds a cost price, a supplier
// or a barcode.

export interface VendorProduct {
  id: string; name: string; slug: string; image: string | null; sku: string | null
  price: number; salePrice: number | null; stock: number; trackInventory: boolean; isActive: boolean
  variants: number; updatedAt: Date; shopId: string
  /** "Sold out on the website": the seller's own switch (setSoldOutHere). */
  soldOutHereAt: Date | null
  /** The product's own price rule in words ("Rs 20 below Daraz", "Price set by you"); null = it follows the shop's. */
  ownRule: string | null
  /** Daraz added an option since the seller last saved a price they typed for this product ("New option from Daraz: check its price"). */
  newOption: boolean
  /** The product's video as the seller is told about it (src/lib/video). */
  video: { state: 'none' | 'processing' | 'failed' | 'queued' | 'ready'; url: string | null; poster: string | null }
  /** The active block that hides this product, found as the reconcile finds it. Never the private note. */
  blocked: VendorProductBlock | null
  /** Who owns the row: DARAZ (the Daraz copy) or SITE (made here; the seller edits it when products.edit is on). */
  master: string
  /** The one word for it in the seller's list (sellerProductState): blocked, rejected, pending, visible or hidden. */
  state: 'pending' | 'rejected' | 'blocked' | 'visible' | 'hidden'
  /** The reviewer's note on a product that was not approved. */
  reviewNote: string | null
  /** A change to its name, pictures, description, video or category waits for review; the approved version is on sale. */
  hasPendingEdit: boolean
}
/** A product row's own rule in words, or null when it follows its shop's. */
function ownRuleWords(priceRule: string | null, priceRuleValue: number | null): string | null {
  const rule = ruleOfRow(priceRule, priceRuleValue)
  return rule ? ruleWords(rule) : null
}

export interface VendorProductBlock {
  blockId: string; reason: string; vendorNote: string | null; since: Date
  reviewRequestedAt: Date | null; reviewAnswer: string | null; reviewAnsweredAt: Date | null
}
export type ProductState = 'visible' | 'hidden' | 'soldout' | 'blocked'
export interface ProductFilters { shopId?: string | null; q?: string | null; state?: ProductState | null; page?: number }

const vendorProductSelect = {
  id: true, name: true, slug: true, images: true, sku: true, price: true, salePrice: true, stock: true,
  trackInventory: true, isActive: true, updatedAt: true, shopId: true, blockedAt: true, soldOutHereAt: true, priceRule: true, priceRuleValue: true, priceRuleAt: true,
  _count: { select: { variants: true } },
  videoUrl: true, videoPending: true, videoPoster: true, videoStatus: true,
  master: true, reviewState: true, reviewNote: true, pendingEdit: true,
} satisfies Prisma.ProductSelect

/**
 * Products of the shops whose catalog the caller may see, by name. A shop id the caller may not
 * see gives an empty list, never another shop's products. A page past the end answers with the
 * last page, like listOrders.
 */
export async function listProducts(access: VendorAccess, filters: ProductFilters):
  Promise<{ products: VendorProduct[]; total: number; page: number; totalPages: number }> {
  const allowed = access.shopsWith('catalog.view')
  const shopIds = filters.shopId ? allowed.filter(id => id === filters.shopId) : allowed
  if (!shopIds.length) return { products: [], total: 0, page: 1, totalPages: 1 }

  const q = (filters.q ?? '').trim().slice(0, 60)
  // Named apart from `where`, and typed with `satisfies`: the blacklist source test resolves names across the file.
  const listed = {
    shopId: { in: shopIds },
    // A blocked row is only under "Blocked": visible and hidden leave it out.
    // So is one waiting for review or not approved: it is on sale under neither.
    ...(filters.state === 'visible' ? { isActive: true, blockedAt: null, reviewState: null }
      : filters.state === 'hidden' ? { isActive: false, blockedAt: null, reviewState: null }
      : filters.state === 'soldout' ? { trackInventory: true, stock: { lte: 0 } }
      : filters.state === 'blocked' ? { blockedAt: { not: null } }
      : {}),
    ...(q ? {
      OR: [
        { name: { contains: q, mode: 'insensitive' as const } },
        { sku: { contains: q, mode: 'insensitive' as const } },
        { variants: { some: { sku: { contains: q, mode: 'insensitive' as const } } } },
      ],
    } : {}),
  } satisfies Prisma.ProductWhereInput
  const total = await prisma.product.count({ where: listed })
  const { page, totalPages } = pageWithin(filters.page, total, PAGE_SIZE)
  const rows = await prisma.product.findMany({
    where: listed, select: vendorProductSelect, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
  })
  // The oldest active block matching each blocked row of the page, in one query: by id, sku or
  // item id, a variant's included (BLOCK_MATCH_SQL, the reconcile's match), so a row blocked
  // through its family still shows why. The private note is not selected.
  const blockedIds = rows.filter(r => r.blockedAt !== null).map(r => r.id)
  const blocks = blockedIds.length ? await prisma.$queryRawUnsafe<(VendorProductBlock & { productId: string })[]>(
    `SELECT DISTINCT ON (p.id) p.id AS "productId", b.id AS "blockId", b.reason, b.vendor_note AS "vendorNote", b.created_at AS since,
            b.review_requested_at AS "reviewRequestedAt", b.review_answer AS "reviewAnswer", b.review_answered_at AS "reviewAnsweredAt"
       FROM products p JOIN product_blocks b ON b.lifted_at IS NULL AND ${BLOCK_MATCH_SQL}
      WHERE p.id = ANY($1::text[]) ORDER BY p.id, b.created_at ASC`,
    blockedIds,
  ) : []
  const blockOf = new Map(blocks.map(({ productId, ...b }) => [productId, b]))
  // The options of the page's seller-priced products, to say which of them Daraz has added to since (newOptionIds).
  const typedIds = rows.filter(r => r.priceRule === 'MANUAL' && r.priceRuleAt !== null).map(r => r.id)
  const options = typedIds.length ? await prisma.productVariant.findMany({
    where: { productId: { in: typedIds }, isActive: true }, select: { id: true, productId: true, isActive: true, createdAt: true, attachedAt: true },
  }) : []
  const products = rows.map(({ images, _count, shopId, blockedAt, priceRule, priceRuleValue, priceRuleAt, videoUrl, videoPending, videoPoster, videoStatus, reviewState, pendingEdit, ...p }) => ({
    ...p, image: images.find(Boolean) ?? null, variants: _count.variants, shopId: shopId ?? '',
    state: sellerProductState({ isActive: p.isActive, blockedAt, reviewState, pendingEdit }),
    hasPendingEdit: hasPendingEdit({ pendingEdit }),
    ownRule: ownRuleWords(priceRule, priceRuleValue),
    newOption: newOptionIds({ priceRule, priceRuleAt }, options.filter(o => o.productId === p.id)).length > 0,
    video: videoSummary({ videoUrl, videoPending, videoPoster, videoStatus }) as VendorProduct['video'],
    blocked: blockedAt ? blockOf.get(p.id) ?? null : null,
  }))
  return { products, total, page, totalPages }
}

export interface OrderFilters { shopId?: string | null; state?: string | null; q?: string | null; page?: number; unprinted?: string | null }

/** The three print states of an order, by the rules the print itself uses. */
const printStates = (order: PrintOrder) => ({
  label: printState('label', order), invoice: printState('invoice', order), pickList: printState('pick-list', order),
})

/**
 * Daraz orders of the shops the caller may see, newest first. Read-only. A page past the end of
 * the list answers with the last page (and says so in `page`), never with no rows: a print takes
 * orders off the "Not printed" list while its reader is on a later page.
 */
export async function listOrders(access: VendorAccess, filters: OrderFilters) {
  const allowed = access.shopsWith('orders.view')
  const shopIds = filters.shopId ? allowed.filter(id => id === filters.shopId) : allowed
  if (!shopIds.length) return { orders: [], total: 0, page: 1, totalPages: 1 }

  const q = (filters.q ?? '').trim().slice(0, 60)
  const closed = closedFilter()
  // "Not printed" is decided item by item. While it is on, Open / Closed is left out: the order's
  // joined status would hide an order with one cancelled item and one item still to go.
  const unprinted = printKind(filters.unprinted)
  const and: Prisma.MarketplaceOrderWhereInput[] = []
  if (q) {
    and.push({
      OR: [
        { externalId: { contains: q } },
        { customerName: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q } },
        { items: { some: { name: { contains: q, mode: 'insensitive' } } } },
      ],
    })
  }
  if (unprinted) and.push(unprintedWhere(unprinted) as Prisma.MarketplaceOrderWhereInput)
  const where: Prisma.MarketplaceOrderWhereInput = {
    shopId: { in: shopIds },
    ...(unprinted ? {} : filters.state === 'open' ? { NOT: closed } : filters.state === 'closed' ? { OR: closed } : {}),
    ...(and.length ? { AND: and } : {}),
  }
  // Counted first, so that the page read is one the list still has.
  const total = await prisma.marketplaceOrder.count({ where })
  const { page, totalPages } = pageWithin(filters.page, total, PAGE_SIZE)
  const rows = await prisma.marketplaceOrder.findMany({ where, orderBy: { placedAt: 'desc' }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, include: { items: true } })
  const orders = rows.map(row => ({ ...row, print: printStates({ ...row, shopId: row.shopId ?? '', shopName: '' }) }))
  return { orders, total, page, totalPages }
}

// ── Printing ────────────────────────────────────────────────────────────────
// Every function narrows the given order ids to the shops the caller may see before it reads or
// writes, so an id that is not the caller's is simply not there.

const printOrderSelect = {
  id: true, shopId: true, externalId: true, customerName: true, city: true,
  labelPrintedAt: true, invoicePrintedAt: true, pickListPrintedAt: true,
  items: {
    select: { externalItemId: true, name: true, sku: true, variation: true, image: true, status: true, trackingCode: true, labelPrintedAt: true },
    orderBy: { id: 'asc' },
  },
  shopRef: { select: { id: true, name: true, slug: true, status: true, connection: { select: { status: true, lastSyncAt: true } } } },
} satisfies Prisma.MarketplaceOrderSelect

/** A shop as the print needs it; the slug is for the server log only. */
export type PrintShopRow = PrintShop & { slug: string }

/**
 * The caller's orders among these ids, as the print rules read them, with every shop involved.
 * By shop name, then oldest first. Empty when none of the ids are the caller's.
 */
export async function ordersForPrint(access: VendorAccess, orderIds: string[]): Promise<{ orders: PrintOrder[]; shops: PrintShopRow[] }> {
  const shopIds = access.shopsWith('orders.view')
  if (!shopIds.length || !orderIds.length) return { orders: [], shops: [] }
  const rows = await prisma.marketplaceOrder.findMany({
    where: { id: { in: orderIds }, shopId: { in: shopIds } },
    select: printOrderSelect,
    orderBy: [{ shopRef: { name: 'asc' } }, { shopId: 'asc' }, { placedAt: 'asc' }, { externalId: 'asc' }],
  })
  const orders: PrintOrder[] = []
  const shops = new Map<string, PrintShopRow>()
  for (const { shopRef, ...row } of rows) {
    if (!shopRef) continue
    orders.push({ ...row, shopId: shopRef.id, shopName: shopRef.name })
    if (!shops.has(shopRef.id)) {
      shops.set(shopRef.id, {
        id: shopRef.id, name: shopRef.name, slug: shopRef.slug, status: shopRef.status,
        connectionStatus: shopRef.connection?.status ?? null, lastSyncAt: shopRef.connection?.lastSyncAt ?? null,
      })
    }
  }
  return { orders, shops: [...shops.values()] }
}

/** The ids among these that are orders of the caller's shops. */
async function ownOrderIds(access: VendorAccess, orderIds: string[]): Promise<string[]> {
  const shopIds = access.shopsWith('orders.view')
  if (!shopIds.length || !orderIds.length) return []
  const rows = await prisma.marketplaceOrder.findMany({ where: { id: { in: orderIds }, shopId: { in: shopIds } }, select: { id: true } })
  return rows.map(r => r.id)
}

/** Sets (or with null clears) the invoice or pick list mark on the caller's orders among these ids. Returns how many. */
export async function markPrinted(access: VendorAccess, orderIds: string[], kind: 'invoice' | 'pick-list', at: Date | null): Promise<number> {
  const shopIds = access.shopsWith('orders.view')
  if (!shopIds.length || !orderIds.length) return 0
  const { count } = await prisma.marketplaceOrder.updateMany({
    where: { id: { in: orderIds }, shopId: { in: shopIds } },
    data: { [markColumn(kind)]: at },
  })
  return count
}

/** After a label print: the orders, and of each the items whose label was in Daraz's answer. Returns the order count. */
export async function markLabels(access: VendorAccess, labels: { orderId: string; externalItemIds: string[] }[], at: Date): Promise<number> {
  const ids = await ownOrderIds(access, labels.map(l => l.orderId))
  if (!ids.length) return 0
  const own = new Set(ids)
  await prisma.$transaction([
    prisma.marketplaceOrder.updateMany({ where: { id: { in: ids } }, data: { labelPrintedAt: at } }),
    ...labels.filter(l => own.has(l.orderId) && l.externalItemIds.length > 0).map(l =>
      prisma.marketplaceOrderItem.updateMany({ where: { orderId: l.orderId, externalItemId: { in: l.externalItemIds } }, data: { labelPrintedAt: at } })),
  ])
  return ids.length
}

/**
 * The label mark set or cleared by hand. Setting it marks the orders and every item of them that
 * is still to go; clearing it clears the orders and every item. Returns the order count.
 */
export async function markLabelsByHand(access: VendorAccess, orderIds: string[], at: Date | null): Promise<number> {
  const ids = await ownOrderIds(access, orderIds)
  if (!ids.length) return 0
  const stillToGo: Prisma.MarketplaceOrderItemWhereInput = at
    ? { NOT: DONE_WORDS.map(word => ({ status: { contains: word, mode: 'insensitive' as const } })) }
    : {}
  await prisma.$transaction([
    prisma.marketplaceOrder.updateMany({ where: { id: { in: ids } }, data: { labelPrintedAt: at } }),
    prisma.marketplaceOrderItem.updateMany({ where: { orderId: { in: ids }, ...stillToGo }, data: { labelPrintedAt: at } }),
  ])
  return ids.length
}

const iso = (at: Date | null) => (at ? at.toISOString() : null)

/**
 * What the print dialog says about ticked orders: each one's marks and its state for each paper,
 * and per shop how old its copy of Daraz's orders is. A read. Orders that are not the caller's
 * are simply absent.
 */
export async function tickedState(access: VendorAccess, orderIds: string[], now = new Date()): Promise<{
  now: string
  orders: {
    id: string; shopId: string; externalId: string; labelPrintedAt: string | null; invoicePrintedAt: string | null; pickListPrintedAt: string | null
    print: { label: PrintState; invoice: PrintState; pickList: PrintState }
  }[]
  shops: { id: string; name: string; copy: string; age: string; warning: string | null }[]
}> {
  const { orders, shops } = await ordersForPrint(access, orderIds)
  return {
    now: now.toISOString(),
    orders: orders.map(o => ({
      id: o.id, shopId: o.shopId, externalId: o.externalId,
      labelPrintedAt: iso(o.labelPrintedAt), invoicePrintedAt: iso(o.invoicePrintedAt), pickListPrintedAt: iso(o.pickListPrintedAt),
      print: printStates(o),
    })),
    shops: shops.map(shop => {
      const copy = copyLine(shop, now)
      const age = ageText(shop.lastSyncAt, now)
      return { id: shop.id, name: shop.name, copy: copy.text, age, warning: copy.stale ? sayStale(shop.name, age) : null }
    }),
  }
}

export async function getOrder(access: VendorAccess, orderId: string) {
  const shopIds = access.shopsWith('orders.view')
  if (!shopIds.length) return null
  return prisma.marketplaceOrder.findFirst({ where: { id: orderId, shopId: { in: shopIds } }, include: { items: true } })
}

/** Recent order-sync runs for the shops whose log the caller may read. */
export async function listRuns(access: VendorAccess, filters: { shopId?: string | null } = {}) {
  const allowed = access.shopsWith('synclog.view')
  const shopIds = filters.shopId ? allowed.filter(id => id === filters.shopId) : allowed
  if (!shopIds.length) return []
  return prisma.syncRun.findMany({ where: { shopId: { in: shopIds } }, orderBy: { startedAt: 'desc' }, take: 40 })
}

const accountSelect = {
  id: true, name: true, contactName: true, phone: true, email: true, pan: true, status: true, approvedAt: true,
} satisfies Prisma.VendorSelect

/** The vendor's business details. Owners only. */
export async function getAccount(access: VendorAccess) {
  if (!access.can('account.manage')) return null
  return prisma.vendor.findUnique({ where: { id: access.vendorId }, select: accountSelect })
}

type AccountRow = Prisma.VendorGetPayload<{ select: typeof accountSelect }>

/**
 * Contact details only: the business name and PAN are what the admin approved. A new phone or
 * email that is blacklisted is refused with one sentence, whichever matched.
 */
export async function updateAccount(access: VendorAccess, input: { contactName?: unknown; phone?: unknown; email?: unknown }):
  Promise<AccountRow | Refusal | null> {
  if (!access.can('account.manage')) return null
  const data: { contactName?: string; phone?: string; email?: string } = {}
  if (input.contactName !== undefined) {
    const v = clean(input.contactName, 80)
    if (!v) return { error: 'Contact name is required' }
    data.contactName = v
  }
  if (input.phone !== undefined) {
    const v = clean(input.phone, 30)
    if (v.replace(/\D/g, '').length < 7) return { error: 'Enter a valid phone number' }
    data.phone = v
  }
  if (input.email !== undefined) {
    const v = clean(input.email, 120)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { error: 'Enter a valid email address' }
    data.email = v
  }
  if (await isIdentityBlocked(identitiesOf({ phones: [data.phone ?? null], emails: [data.email ?? null] }))) {
    return { error: IDENTITY_REFUSAL_ACCOUNT, status: 403 }
  }
  return prisma.vendor.update({ where: { id: access.vendorId }, data, select: accountSelect })
}
