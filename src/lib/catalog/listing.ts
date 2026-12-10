import 'server-only'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { searchMatches } from '@/lib/product-search'
import { listSql, visibleSql } from '@/lib/catalog/scope'
import type { ShopScope } from '@/lib/catalog/shop-state'
import { orderMatches, pageOfRow, rankRow, toRanked } from '../../../scripts/catalog/listing-rules.mjs'

// Ranked lists: the ids of a page in ranked order, with the exact total of the same filter.
// The order and the row rule are in scripts/catalog/rank.mjs and listing-rules.mjs; the stored
// score is written by the rank refresh. This file only asks the database.
//
// A caller comes here only when the marketplace is on and the sort is absent or `best`
// (usesRanking in listing-rules.mjs). In every other case it runs the query it always ran.

export interface ListingFilters {
  category?: string
  shopId?: string
  /** The automatic flag or the admin's own pick: what a public answer calls isFeatured. */
  featured?: boolean
  isNew?: boolean
  onSale?: boolean
  inStock?: boolean
  flash?: boolean
  minPrice?: number
  maxPrice?: number
  search?: string
}

interface RankedRow {
  id: string
  shop_id: string | null
  stock: number
  track_inventory: boolean
  rank_score: number
  created_at: Date
}

const RANK_COLUMNS = Prisma.sql`p.id, p.shop_id, p.stock, p.track_inventory, p.rank_score::float8 AS rank_score, p.created_at`
// In stock first, then the stored score, newer, id: compareRanked without the search keys.
const RANK_ORDER = Prisma.sql`(NOT p.track_inventory OR p.stock > 0) DESC, p.rank_score DESC, p.created_at DESC, p.id`

/** The filters as SQL conditions on `products p`, the shop filter first. The same list for the page and its count. */
function conditions(filters: ListingFilters, shop: Prisma.Sql, now: Date): Prisma.Sql {
  const and: Prisma.Sql[] = [Prisma.sql`p.is_active`, shop]
  // The moment as UTC text for the `timestamp` columns: the same whatever the session's zone.
  const at = Prisma.sql`${now.toISOString().replace('T', ' ').replace('Z', '')}::timestamp`
  if (filters.shopId)   and.push(Prisma.sql`p.shop_id = ${filters.shopId}`)
  if (filters.category) and.push(Prisma.sql`EXISTS (SELECT 1 FROM categories c WHERE c.id = p.category_id AND c.slug = ${filters.category})`)
  if (filters.featured) and.push(Prisma.sql`(p.is_featured OR p.featured_by_admin)`)
  if (filters.isNew)    and.push(Prisma.sql`p.is_new`)
  if (filters.onSale)   and.push(Prisma.sql`p.sale_price IS NOT NULL`)
  if (filters.inStock)  and.push(Prisma.sql`p.stock > 0`)
  if (filters.flash) {
    and.push(
      Prisma.sql`p.sale_price IS NOT NULL`,
      Prisma.sql`(p.sale_price_expires_at IS NULL OR p.sale_price_expires_at > ${at})`,
      Prisma.sql`(p.sale_price_starts_at IS NULL OR p.sale_price_starts_at <= ${at})`,
    )
  }
  if (filters.minPrice != null && Number.isFinite(filters.minPrice)) and.push(Prisma.sql`p.price >= ${filters.minPrice}`)
  if (filters.maxPrice != null && Number.isFinite(filters.maxPrice)) and.push(Prisma.sql`p.price <= ${filters.maxPrice}`)
  return Prisma.join(and, ' AND ')
}

/**
 * The ids of one page of a ranked list, and how many products the filters match in all.
 *
 * Without a search the database orders and pages. With one, the matches (at most 200) are
 * narrowed by the other filters in SQL and ordered here: in stock, match tier, score (plus the
 * follower lift for `followedShopIds`), closeness. A flash list is spread on its first page:
 * at most three products of one shop while there are others to show.
 *
 * `within: 'visible'` also lists a shop that is closed for the day. It is accepted only with
 * `filters.shopId`: it exists for a shop's own store page and for nothing else.
 */
export async function rankedIds(
  filters: ListingFilters,
  opts: { scope: ShopScope; page: number; pageSize: number; within?: 'list' | 'visible'; followedShopIds?: string[]; now?: Date },
): Promise<{ ids: string[]; total: number }> {
  const { scope } = opts
  const within = opts.within ?? 'list'
  if (within === 'visible' && !filters.shopId) throw new Error("rankedIds: within 'visible' needs filters.shopId")
  const now = opts.now ?? new Date()
  const pageSize = Math.max(1, Math.floor(opts.pageSize) || 1)
  const page = Math.max(1, Math.floor(opts.page) || 1)
  const offset = (page - 1) * pageSize
  const shop = within === 'visible' ? visibleSql(scope, 'p') : listSql(scope, 'p')
  const where = conditions(filters, shop, now)

  if (filters.search) {
    const matches = await searchMatches(filters.search, within === 'visible'
      ? { shopIds: scope.pageShopIds, noShop: scope.noShop.visible, shopId: filters.shopId }
      : { shopIds: scope.listShopIds, noShop: scope.noShop.listable, shopId: filters.shopId })
    if (matches.length === 0) return { ids: [], total: 0 }
    const rows = await prisma.$queryRaw<RankedRow[]>`
      SELECT ${RANK_COLUMNS} FROM products p
       WHERE p.id IN (${Prisma.join(matches.map(m => m.id))}) AND ${where}`
    const ordered = orderMatches(rows.map(toRanked), matches, opts.followedShopIds ?? [])
    const pageRows = filters.flash
      ? pageOfRow(ordered, { page, pageSize, houseShopId: scope.houseShopId })
      : ordered.slice(offset, offset + pageSize)
    return { ids: pageRows.map(r => r.id), total: ordered.length }
  }

  if (filters.flash) {
    // The whole flash list in ranked order (it is short), so that the first page can be spread
    // over shops and the later pages still hold every other product once.
    const rows = await prisma.$queryRaw<RankedRow[]>`
      SELECT ${RANK_COLUMNS} FROM products p WHERE ${where} ORDER BY ${RANK_ORDER}`
    const all = rows.map(toRanked)
    return { ids: pageOfRow(all, { page, pageSize, houseShopId: scope.houseShopId }).map(r => r.id), total: all.length }
  }

  const [rows, count] = await Promise.all([
    prisma.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM products p WHERE ${where} ORDER BY ${RANK_ORDER} LIMIT ${pageSize} OFFSET ${offset}`,
    prisma.$queryRaw<{ total: number }[]>`SELECT COUNT(*)::int AS total FROM products p WHERE ${where}`,
  ])
  return { ids: rows.map(r => r.id), total: Number(count[0]?.total) || 0 }
}

/**
 * A home row: of the candidates that are listable, the best `take` in ranked order, at most
 * three of one shop while there are others to show.
 */
export async function rankedRow(candidateIds: string[], opts: { scope: ShopScope; take: number }): Promise<string[]> {
  if (candidateIds.length === 0) return []
  const rows = await prisma.$queryRaw<RankedRow[]>`
    SELECT ${RANK_COLUMNS} FROM products p
     WHERE p.id IN (${Prisma.join(candidateIds)}) AND p.is_active AND ${listSql(opts.scope, 'p')}`
  return rankRow(rows.map(toRanked), { take: opts.take, houseShopId: opts.scope.houseShopId })
}

/**
 * Of `productIds` (the products of running sponsored bookings), those that pass the very
 * conditions of the list they would be shown in (`conditions`, the shop filter `listSql`,
 * blocked products out) and are in stock (isInStock: stock not tracked, or above 0). With
 * `matchIds` (a search) only those of the search's own match set. Each with its category.
 */
export async function sponsoredMatches(
  productIds: string[],
  filters: ListingFilters,
  opts: { scope: ShopScope; now: Date; matchIds?: string[] },
): Promise<{ id: string; category_id: string | null }[]> {
  const ids = opts.matchIds ? productIds.filter(id => opts.matchIds!.includes(id)) : productIds
  if (ids.length === 0) return []
  const where = conditions({ ...filters, search: undefined }, listSql(opts.scope, 'p'), opts.now)
  return prisma.$queryRaw<{ id: string; category_id: string | null }[]>`
    SELECT p.id, p.category_id FROM products p
     WHERE p.id IN (${Prisma.join(ids)}) AND ${where} AND (NOT p.track_inventory OR p.stock > 0)`
}

/** Rows read by id, put in the order of `ids`; an id with no row is skipped. */
export function inOrderOf<T extends { id: string }>(ids: string[], rows: T[]): T[] {
  const byId = new Map(rows.map(r => [r.id, r]))
  return ids.map(id => byId.get(id)).filter((r): r is T => r !== undefined)
}
