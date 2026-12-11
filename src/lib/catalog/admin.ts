import 'server-only'
import { prisma } from '@/lib/prisma'
import { prismaDb } from '@/lib/pg-adapter'
import { refreshRanks } from '../../../scripts/catalog/rank-refresh-lib.mjs'
import {
  LIVE_KEY, catalogDeleteRefusal, parseShopCatalogPatch, publicSinceStamps, withTierPin,
  type ShopFacts,
} from '@/lib/catalog/shop-state'

// The platform admin's writes to a shop's place on the storefront. The rules (what may be
// sent, which two changes of the platform's own shop need its name typed, which shops get
// their first public moment) are in shop-state.ts; this file reads the rows and writes.
// Callers are ADMIN routes, and they revalidate the storefront after a write.

/**
 * Applies an admin's catalog settings to one shop of this vendor. Null when the vendor has
 * no such shop (or it was removed). `confirm` comes back, with nothing written, when the
 * platform's own shop would be unlisted or given a limit without its name typed.
 */
export async function updateShopCatalog(vendorId: string, shopId: string, raw: unknown):
  Promise<{ ok: true } | { error: string } | { confirm: 'unlist' | 'limit'; message: string } | null> {
  // The vendor id in the WHERE keeps this to a shop of the vendor on the page.
  const where = { id: shopId, vendorId, status: { not: 'ARCHIVED' as const } }
  const shop = await prisma.shop.findFirst({
    where,
    select: { name: true, listed: true, vendor: { select: { isPlatform: true } } },
  })
  if (!shop) return null

  const parsed = parseShopCatalogPatch(raw, { isPlatform: shop.vendor.isPlatform, name: shop.name, listed: shop.listed })
  if (!('patch' in parsed)) return parsed

  // A tier or limit set by hand pins the shop, so the daily score job leaves both alone.
  const changed = await prisma.shop.updateMany({ where, data: withTierPin(parsed.patch) })
  if (!changed.count) return null
  // The tier and the featured switch are inputs of every product's score, and listing a shop
  // changes what the others are compared with: the scores follow in this request, not at the next cron run.
  if ('tier' in parsed.patch || 'featured' in parsed.patch || 'listed' in parsed.patch) await refreshRanksQuietly()
  return { ok: true }
}

export const APPEARANCE_RESETS = ['remove-logo', 'remove-banner', 'reset-look'] as const
export type AppearanceReset = (typeof APPEARANCE_RESETS)[number]

/**
 * The platform's answer to a picture it does not want on the store: removes a shop's logo or
 * cover, or puts its template and colour back to the defaults. Null when the vendor has no such
 * shop; `error` for an unknown action. The file itself stays until the shop's next upload of that
 * kind clears it.
 */
export async function resetShopAppearance(vendorId: string, shopId: string, action: unknown):
  Promise<{ ok: true } | { error: string } | null> {
  if (!APPEARANCE_RESETS.includes(action as AppearanceReset)) return { error: 'appearance must be remove-logo, remove-banner or reset-look' }
  const data = action === 'remove-logo' ? { logo: null }
    : action === 'remove-banner' ? { banner: null }
    : { pageTemplate: null, accent: null, themePreset: null }
  const changed = await prisma.shop.updateMany({ where: { id: shopId, vendorId }, data })
  return changed.count ? { ok: true } : null
}

/**
 * Brings the stored ranking scores up to date after an admin's change, through Prisma. The
 * library is the one the cron script runs (never import that script: it exits the process).
 * A failure is logged and changes nothing about the caller's answer; the hourly run repairs it.
 */
export async function refreshRanksQuietly(): Promise<void> {
  try {
    await refreshRanks(prismaDb)
  } catch (err) {
    console.error(`rank refresh failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}

interface StampRow {
  id: string
  slug: string
  status: ShopFacts['status']
  listed: boolean
  daily_order_limit: number | null
  catalog_synced_at: Date | null
  catalog_backfilled_at: Date | null
  public_since: Date | null
  vendor_status: ShopFacts['vendorStatus']
  is_platform: boolean
  banned: boolean
  holiday_start: string | null
  holiday_end: string | null
  maintenance_since: Date | null
  maintenance_until: Date | null
  maintenance_by: 'VENDOR' | 'ADMIN' | null
}

/**
 * Stamps `public_since` on every shop that is not hidden and has none, and returns how many.
 * Called after each write that can make a shop public: listing it, reinstating its vendor,
 * the live switch going on. The shops are read as the scope reads them. Today's order count
 * is not: a shop at its limit is closed, which is still public.
 */
export async function stampPublicSince(now: Date = new Date()): Promise<number> {
  const [rows, setting] = await Promise.all([
    prisma.$queryRaw<StampRow[]>`
      SELECT s.id, s.slug, s.status::text AS status, s.listed, s.daily_order_limit,
             s.catalog_synced_at, s.catalog_backfilled_at, s.public_since,
             s.holiday_start, s.holiday_end, s.maintenance_since, s.maintenance_until, s.maintenance_by,
             v.status::text AS vendor_status, v.is_platform,
             (s.banned_at IS NOT NULL OR v.banned_at IS NOT NULL) AS banned
        FROM shops s
        JOIN vendors v ON v.id = s.vendor_id
       WHERE s.status <> 'ARCHIVED'
       ORDER BY s.created_at, s.id
    `,
    prisma.$queryRaw<{ value: string }[]>`SELECT value FROM app_settings WHERE key = ${LIVE_KEY}`,
  ])

  // Legacy mode (no backfilled house shop) is today's single-seller store whatever the
  // setting says: no seller's shop is public there, so none is stamped.
  const backfilled = rows.some(r => r.slug === 'trendwave' && r.is_platform && r.catalog_backfilled_at !== null)
  const live = backfilled && setting[0]?.value === 'true'

  const ids = publicSinceStamps(
    rows.map(r => ({
      id: r.id,
      publicSince: r.public_since,
      facts: {
        status: r.status,
        listed: r.listed,
        vendorStatus: r.vendor_status,
        isPlatform: r.is_platform,
        dailyOrderLimit: r.daily_order_limit,
        ordersToday: 0,
        catalogSyncedAt: r.catalog_synced_at,
        banned: r.banned,
        // A shop closed by a mode of its own is still public, like one at its limit.
        holidayStart: r.holiday_start,
        holidayEnd: r.holiday_end,
        maintenanceSince: r.maintenance_since,
        maintenanceUntil: r.maintenance_until,
        maintenanceBy: r.maintenance_by,
      },
    })),
    live,
    now,
  )
  if (ids.length === 0) return 0
  // `publicSince: null` again in the WHERE: a stamp written a moment ago by another request stays.
  const stamped = await prisma.shop.updateMany({ where: { id: { in: ids }, publicSince: null }, data: { publicSince: now } })
  return stamped.count
}

/**
 * The stamp for a route that has already written what it was asked to: a failure is logged
 * and changes nothing about the answer, so the storefront is still revalidated and the
 * decision email still goes. The next write that can make a shop public stamps again.
 */
export async function stampPublicSinceQuietly(): Promise<void> {
  try {
    await stampPublicSince()
  } catch (err) {
    console.error(`public-since stamp failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Deletes every product of a removed shop of an outside seller, with their variants,
 * options, reviews, questions and answers, restock requests, wishlist rows and inventory
 * logs, in one transaction. The admin's tool
 * for a SKU conflict the catalog job could not settle by itself. Null when the vendor has no
 * such shop; `error` when the shop is not removed, is the platform's, or its name was not typed.
 */
export async function deleteArchivedCatalog(vendorId: string, shopId: string, confirm: string):
  Promise<{ deleted: number } | { error: string } | null> {
  const shop = await prisma.shop.findFirst({
    where: { id: shopId, vendorId },
    select: { name: true, status: true, bannedAt: true, vendor: { select: { isPlatform: true } } },
  })
  if (!shop) return null
  // A banned shop keeps its products: deleting them would free its skus for another shop.
  const refusal = catalogDeleteRefusal({ status: shop.status, isPlatform: shop.vendor.isPlatform, name: shop.name, banned: shop.bannedAt !== null }, confirm)
  if (refusal) return { error: refusal }

  // Every statement names the shop itself, never a list of ids read earlier. The shop's
  // state is tested again inside the transaction, so a shop restored meanwhile keeps its products.
  const of = { product: { shopId } }
  return prisma.$transaction(async tx => {
    const still = await tx.shop.findFirst({ where: { id: shopId, vendorId, status: 'ARCHIVED', bannedAt: null, vendor: { isPlatform: false } }, select: { id: true } })
    if (!still) return { error: 'Only the catalog of a removed shop can be deleted' }
    await tx.review.deleteMany({ where: of })
    // Wishlist rows have no relation to a product, so they are matched by a subquery.
    await tx.$executeRaw`DELETE FROM wishlist_items WHERE product_id IN (SELECT id FROM products WHERE shop_id = ${shopId})`
    // Questions (with their answers) and restock requests hold a bare product id too.
    await tx.$executeRaw`DELETE FROM product_answers WHERE question_id IN (SELECT q.id FROM product_questions q JOIN products p ON p.id = q.product_id WHERE p.shop_id = ${shopId})`
    await tx.$executeRaw`DELETE FROM product_questions WHERE product_id IN (SELECT id FROM products WHERE shop_id = ${shopId})`
    await tx.$executeRaw`DELETE FROM back_in_stock_subscriptions WHERE product_id IN (SELECT id FROM products WHERE shop_id = ${shopId})`
    await tx.inventoryLog.deleteMany({ where: of })
    await tx.productVariant.deleteMany({ where: of })
    await tx.productOption.deleteMany({ where: of })
    const gone = await tx.product.deleteMany({ where: { shopId } })
    return { deleted: gone.count }
  })
}
