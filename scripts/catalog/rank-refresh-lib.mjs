// The rank refresh: reads every active product's inputs, scores them with the pure functions of
// rank.mjs, writes the scores that moved, and keeps each shop's product count and rating.
//
// This file has no top-level statement that connects, reads the environment or exits, so a route
// handler can import it (through src/lib/pg-adapter.ts) as safely as the command line does
// (rank-refresh.mjs, which is the file that connects and exits, and which no route may import).
//
// Two drivers run the same statements: raw pg (the command line and the catalog jobs) and Prisma's
// $queryRawUnsafe (the admin routes). pg hands COUNT and SUM over as text, Prisma as BigInt and
// Decimal, and Prisma returns rows only, never a rowCount. So every number is cast in the SQL,
// every number read from a row goes through toNumber, every moment is sent as UTC text and read
// back as epoch seconds, and what was written is counted here, in JavaScript.
import { groupKey, landedPrice, othersMedians, priceScore, rankScore, ratingScore, salesScore } from './rank.mjs'

/** The store's charge for an ordinary delivery, used only to compare prices. Setting RANK_STANDARD_DELIVERY. */
export const DEFAULT_STANDARD_DELIVERY = 100
/** As /api/store-config reads FREE_DELIVERY_THRESHOLD. */
export const DEFAULT_FREE_DELIVERY_THRESHOLD = 5000
/** A product with no shop on a database with no house shop is scored as the house shop's would be (HOUSE_TIER in assign-products-plan.mjs). */
const NO_SHOP_TIER = 'TOP'
const SALES_DAYS = 30
const MOVED_BY = 0.01
const DAY_MS = 86_400_000

// The SQL twin of nextPublicSince over `shopState !== 'hidden'` (src/lib/catalog/shop-state.ts,
// used by stampPublicSince in src/lib/catalog/admin.ts). The admin routes stamp at the moment of
// the change; this is the backstop for anything they missed. Change one, change the other.
// $1 = whether sellers' listings are live (the switch, and only on a backfilled database).
const NEVER_PUBLIC_YET = `
    FROM vendors v
   WHERE v.id = s.vendor_id AND s.public_since IS NULL AND s.listed AND s.status <> 'ARCHIVED'
     AND v.status = 'ACTIVE' AND (v.is_platform OR $1::boolean)`

export const SQL = {
  settings: `SELECT key, value FROM app_settings WHERE key IN ('VENDOR_LISTINGS_LIVE', 'FREE_DELIVERY_THRESHOLD', 'RANK_STANDARD_DELIVERY')`,

  // The house shop: the platform vendor's shop with the slug trendwave, whatever its status.
  house: `
  SELECT s.id, (s.catalog_backfilled_at IS NOT NULL) AS backfilled
    FROM shops s
    JOIN vendors v ON v.id = s.vendor_id
   WHERE s.slug = 'trendwave' AND v.is_platform
   ORDER BY s.created_at, s.id
   LIMIT 1`,

  stamp: `
  UPDATE shops s SET public_since = $2::timestamp${NEVER_PUBLIC_YET}
  RETURNING s.id`,

  wouldStamp: `
  SELECT s.id
    FROM shops s
   WHERE EXISTS (SELECT 1${NEVER_PUBLIC_YET})`,

  // Every active product with its variants and its shop's standing. $1 = the house shop's id (or
  // null): a product with no shop reads the house shop's tier, dates and flags.
  // `orderable` is the SQL twin of orderBlock's "not-open" (src/lib/catalog/shop-state.ts): in
  // this piece only the platform's shops can be ordered from. Piece 4 changes both together.
  products: `
  SELECT p.id, p.shop_id, p.category_id, p.daraz_category_id,
         p.price::float8 AS price, p.sale_price::float8 AS sale_price,
         EXTRACT(EPOCH FROM p.sale_price_starts_at)::float8 AS sale_starts,
         EXTRACT(EPOCH FROM p.sale_price_expires_at)::float8 AS sale_ends,
         p.stock::int AS stock, p.track_inventory, p.rating::float8 AS rating, p.review_count::int AS review_count,
         p.featured_by_admin, p.rank_score::float8 AS rank_score,
         s.id AS owner_id, s.tier::text AS tier, EXTRACT(EPOCH FROM s.public_since)::float8 AS public_since,
         s.featured AS shop_featured, s.listed AS shop_listed,
         COALESCE(vn.is_platform, false) AS orderable,
         COALESCE((SELECT json_agg(json_build_object('price', v.price, 'stock', v.stock, 'active', v.is_active))
                     FROM product_variants v WHERE v.product_id = p.id), '[]'::json) AS variants
    FROM products p
    LEFT JOIN shops s ON s.id = COALESCE(p.shop_id, $1::text)
    LEFT JOIN vendors vn ON vn.id = s.vendor_id
   WHERE p.is_active AND p.blocked_at IS NULL AND p.review_state IS NULL`,

  // Distinct delivered orders, not units: one order of 50 is one, and an order nobody accepted at
  // the door is none. (/api/products/trending is not a model: it counts every order row.)
  // House orders only: a seller's hand-entered "delivered" is not proof (Task 29 lets a
  // courier-proven delivery in).
  sales: `
  SELECT oi.product_id, COUNT(DISTINCT o.id)::int AS orders
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
   WHERE o.status = 'DELIVERED' AND o.created_at >= $1::timestamp
     AND o.shop_id IS NULL
   GROUP BY oi.product_id`,

  writeScores: `
  UPDATE products p SET rank_score = d.score
    FROM unnest($1::text[], $2::float8[]) AS d(id, score)
   WHERE p.id = d.id`,

  // Each shop's stored figures beside what they should be. $1 = the house shop's id (or null),
  // which also owns the products with no shop. Blocked products are not counted, and a banned shop
  // counts none while banned (the admin blacklist); the first run after the lift counts them again.
  shops: `
  SELECT s.id, s.product_count::int AS product_count, s.rating_count::int AS rating_count, s.rating_avg::float8 AS rating_avg,
         COUNT(p.id)::int AS products, COALESCE(SUM(p.review_count), 0)::int AS reviews,
         COALESCE(SUM(p.rating * p.review_count) / NULLIF(SUM(p.review_count), 0), 0)::float8 AS rating
    FROM shops s
    LEFT JOIN products p ON p.is_active AND p.blocked_at IS NULL AND p.review_state IS NULL AND COALESCE(p.shop_id, $1::text) = s.id AND s.banned_at IS NULL
   GROUP BY s.id`,

  writeShops: `
  UPDATE shops s SET product_count = d.products, rating_count = d.reviews, rating_avg = d.rating
    FROM unnest($1::text[], $2::int[], $3::int[], $4::float8[]) AS d(id, products, reviews, rating)
   WHERE s.id = d.id`,
}

/** number | string | bigint | Decimal-like | null → number; 0 for null and for anything unreadable. */
export function toNumber(v) {
  if (v == null) return 0
  let n
  if (typeof v === 'number') n = v
  else if (typeof v === 'bigint' || typeof v === 'string') n = Number(v)
  else if (typeof v.toNumber === 'function') n = v.toNumber()
  else n = Number(String(v))
  return Number.isFinite(n) ? n : 0
}

const orNull = v => (v == null ? null : toNumber(v))
const moment = seconds => (seconds == null ? null : new Date(toNumber(seconds) * 1000))
/** A moment as UTC text for a `timestamp` column: the same through pg and through Prisma, whatever the session's zone. */
const utcText = date => date.toISOString().replace('Z', '')

/**
 * The shop and flag inputs of rankScore for one row of the product read. `productFeatured` is
 * featured_by_admin and nothing else: the row's is_featured (the morning sync's flag) is never
 * looked at, here or in the statement.
 */
export function scoreInputs(row) {
  return {
    tier: row.tier ?? NO_SHOP_TIER,
    publicSince: moment(row.public_since),
    productFeatured: row.featured_by_admin === true,
    shopFeatured: row.shop_featured === true,
  }
}

function priceInputs(row) {
  const variants = typeof row.variants === 'string' ? JSON.parse(row.variants) : (row.variants ?? [])
  return {
    price: toNumber(row.price),
    salePrice: orNull(row.sale_price),
    salePriceStartsAt: moment(row.sale_starts),
    salePriceExpiresAt: moment(row.sale_ends),
    trackInventory: row.track_inventory !== false,
    darazCategoryId: row.daraz_category_id,
    categoryId: row.category_id,
    variants: variants.map(v => ({ price: orNull(v.price), stock: toNumber(v.stock), isActive: v.active !== false })),
  }
}

const positive = (text, fallback) => {
  const n = Number(text)
  return text != null && String(text).trim() !== '' && Number.isFinite(n) && n >= 0 ? n : fallback
}

/**
 * Refreshes every active product's stored score. Returns how many products were scored, how many
 * scores were written (`changed`), how many shops had their figures written, and how many shops
 * got their first public moment. With `dryRun` it reads and counts and writes nothing.
 */
export async function refreshRanks(db, { now = new Date(), dryRun = false } = {}) {
  const settings = new Map((await db.query(SQL.settings)).rows.map(r => [r.key, r.value]))
  const house = (await db.query(SQL.house)).rows[0] ?? null
  const houseId = house?.id ?? null
  // Without a backfilled house shop the store is today's single-seller one whatever the setting says.
  const live = house?.backfilled === true && settings.get('VENDOR_LISTINGS_LIVE') === 'true'
  const delivery = {
    now,
    standardFee: positive(settings.get('RANK_STANDARD_DELIVERY'), DEFAULT_STANDARD_DELIVERY),
    freeOver: positive(settings.get('FREE_DELIVERY_THRESHOLD'), DEFAULT_FREE_DELIVERY_THRESHOLD),
  }

  // 1. First public moments.
  const stampedRows = dryRun
    ? (await db.query(SQL.wouldStamp, [live])).rows
    : (await db.query(SQL.stamp, [live, utcText(now)])).rows
  const stampedNow = new Set(stampedRows.map(r => r.id))

  // 2 and 3. Products, and their delivered orders of the last 30 days.
  const rows = (await db.query(SQL.products, [houseId])).rows
  const salesRows = (await db.query(SQL.sales, [utcText(new Date(now.getTime() - SALES_DAYS * DAY_MS))])).rows
  const orders = new Map(salesRows.map(r => [r.product_id, toNumber(r.orders)]))

  // 4. Each product against the listed, orderable products of other shops in its group.
  const products = rows.map(row => {
    const p = priceInputs(row)
    return {
      row,
      id: row.id,
      // A row with no shop at all (no house shop on this database) is the store's own and counts as listed.
      listed: row.owner_id == null ? true : row.shop_listed === true,
      // A price is binding only where an order can be placed. A shop that cannot be ordered from
      // could advertise any price for nothing (its price rule goes down to -50%), so its products
      // get the neutral price score and are nobody's comparison.
      orderable: row.owner_id == null ? true : row.orderable === true,
      shopKey: row.shop_id ?? houseId ?? '',
      group: groupKey(p),
      landed: landedPrice(p, delivery),
    }
  })
  const medians = othersMedians(products.filter(p => p.listed && p.orderable))

  const ids = []
  const scores = []
  for (const p of products) {
    const inputs = scoreInputs(p.row)
    if (inputs.publicSince === null && stampedNow.has(p.row.owner_id)) inputs.publicSince = now
    const score = rankScore({
      ...inputs,
      price: p.orderable ? priceScore(p.landed, medians.get(p.id) ?? null) : 0.5,
      sales: salesScore(orders.get(p.id) ?? 0),
      rating: ratingScore(toNumber(p.row.rating), toNumber(p.row.review_count)),
    }, now)
    if (Math.abs(score - toNumber(p.row.rank_score)) > MOVED_BY) {
      ids.push(p.id)
      scores.push(score)
    }
  }
  // 5. `changed` is this array's length: Prisma's adapter answers with rows only, never a rowCount.
  if (ids.length > 0 && !dryRun) await db.query(SQL.writeScores, [ids, scores])

  // 6. Each shop's product count, review count and review-weighted rating.
  const moved = (await db.query(SQL.shops, [houseId])).rows
    .map(r => ({
      id: r.id, products: toNumber(r.products), reviews: toNumber(r.reviews), rating: toNumber(r.rating),
      was: [toNumber(r.product_count), toNumber(r.rating_count), toNumber(r.rating_avg)],
    }))
    .filter(s => s.was[0] !== s.products || s.was[1] !== s.reviews || Math.abs(s.was[2] - s.rating) > 1e-9)
  if (moved.length > 0 && !dryRun) {
    await db.query(SQL.writeShops, [moved.map(s => s.id), moved.map(s => s.products), moved.map(s => s.reviews), moved.map(s => s.rating)])
  }

  return { products: rows.length, changed: ids.length, shops: moved.length, stamped: stampedRows.length }
}
