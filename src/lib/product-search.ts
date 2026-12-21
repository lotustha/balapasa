import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

// One product search for the whole storefront (results page, navbar suggestions, mobile app), so
// they always agree. Ranks exact phrases first, then names containing every word, then close
// spellings (PostgreSQL pg_trgm: "bottel" finds "bottle"), then brand / SKU / tag / description hits.

const MAX_MATCHES = 200
// word_similarity of a misspelled word against a name it belongs to is ~0.55-0.8; unrelated text ~0.2.
const FUZZY_THRESHOLD = 0.45
const MAX_QUERY_LENGTH = 80

export function normalizeQuery(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_LENGTH)
}

export interface SearchMatch { id: string; tier: number; closeness: number }

/**
 * Active products matching `query`, best match first, each with how it matched: `tier` (4 the
 * exact phrase in the name, 3 every word in the name, 2 a close spelling, 1 a brand / SKU / tag /
 * description hit) and `closeness` (how near the spelling is to the name, 0 to 1). At most 200.
 *
 * With `opts.shopIds` only products of those shops match, plus products with no shop when
 * `opts.noShop` is true: public callers pass the scope's listable shops. `opts.shopId` narrows
 * to one shop on top of that (a shop's own page). Without `opts` the search sees every active
 * product (the staff bot).
 */
export async function searchMatches(
  query: string,
  opts?: { shopIds?: string[] | null; noShop?: boolean; shopId?: string },
): Promise<SearchMatch[]> {
  const q = normalizeQuery(query)
  if (!q) return []
  const words = q.toLowerCase().split(' ').filter(w => w.length > 1)
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`

  const shopIds = opts?.shopIds ?? null
  const noShop = opts?.noShop === true
  const oneShop = opts?.shopId ?? null
  // The same condition twice: for the ranked statement and for the plain fallback.
  const shopsSql = shopIds === null
    ? Prisma.sql`TRUE`
    : Prisma.sql`(shop_id = ANY(${shopIds}::text[]) OR (${noShop}::boolean AND shop_id IS NULL))`
  const shopSql = oneShop === null ? shopsSql : Prisma.sql`${shopsSql} AND shop_id = ${oneShop}`
  const shopAnd: Prisma.ProductWhereInput[] = []
  if (shopIds !== null) shopAnd.push({ OR: [{ shopId: { in: shopIds } }, ...(noShop ? [{ shopId: null }] : [])] })
  if (oneShop !== null) shopAnd.push({ shopId: oneShop })
  const shopWhere: Prisma.ProductWhereInput = shopAnd.length ? { AND: shopAnd } : {}

  try {
    const rows = await prisma.$queryRaw<{ id: string; tier: number; closeness: number }[]>`
      SELECT id, tier::int AS tier, closeness::float8 AS closeness FROM (
        SELECT id, view_count, created_at,
          CASE
            WHEN name ILIKE ${like} THEN 4
            WHEN ${words}::text[] <> '{}' AND (SELECT bool_and(name ILIKE '%' || w || '%') FROM unnest(${words}::text[]) AS w) THEN 3
            WHEN word_similarity(${q}, name) >= ${FUZZY_THRESHOLD} THEN 2
            WHEN brand ILIKE ${like} OR sku ILIKE ${like} OR ${q} = ANY(tags) OR description ILIKE ${like} THEN 1
            ELSE 0
          END AS tier,
          word_similarity(${q}, name) AS closeness
        FROM products
        WHERE is_active
          AND ${shopSql}
          AND blocked_at IS NULL
          AND review_state IS NULL
      ) ranked
      WHERE tier > 0
      ORDER BY tier DESC, closeness DESC, view_count DESC, created_at DESC
      LIMIT ${MAX_MATCHES}
    `
    return rows.map(r => ({ id: r.id, tier: Number(r.tier) || 0, closeness: Number(r.closeness) || 0 }))
  } catch (err) {
    // pg_trgm not installed on this database: fall back to plain matching rather than failing search.
    console.warn('[search] fuzzy search unavailable, using plain matching:', err instanceof Error ? err.message.slice(0, 120) : err)
    const rows = await prisma.product.findMany({
      where: {
        isActive: true,
        ...shopWhere,
        blockedAt: null,
        reviewState: null,
        OR: [
          { name:        { contains: q, mode: 'insensitive' } },
          { brand:       { contains: q, mode: 'insensitive' } },
          { sku:         { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } },
          { tags:        { hasSome: [q] } },
        ],
      },
      select: { id: true },
      orderBy: { viewCount: 'desc' },
      take: MAX_MATCHES,
    })
    // Plain matching cannot tell how well a product matched: every hit is the lowest tier.
    return rows.map(r => ({ id: r.id, tier: 1, closeness: 0 }))
  }
}

/**
 * Ids of active products matching `query`, best match first. Empty array when nothing matches.
 * The same matches and order as searchMatches.
 */
export async function searchProductIds(
  query: string,
  opts?: { shopIds?: string[] | null; noShop?: boolean },
): Promise<string[]> {
  return (await searchMatches(query, opts)).map(m => m.id)
}

/** Records a search someone ran, so the admin can see what shoppers look for and do not find. */
export function logSearch(query: string, results: number): void {
  const q = normalizeQuery(query).toLowerCase()
  if (q.length < 3) return
  prisma.searchLog.create({ data: { query: q, results } }).catch(() => {})
}
