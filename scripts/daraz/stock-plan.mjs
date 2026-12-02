// A vendor shop's stock on the website: Daraz's figure, minus what was sold here and Daraz does not know about
// yet. Without the subtraction the morning copy would hand back a unit sold here the evening before, and it
// could be sold twice. The house shop has no reservation: its statements stay in catalog-lib.mjs, untouched.
//
// No imports: the catalog job (catalog-lib.mjs) builds its two vendor stock statements from here, and the
// tests read the text.

/** How far back an order of the shop still holds its units: older than this, Daraz has long caught up. */
export const RESERVE_DAYS = 14

/** What the site writes for one product or variant. */
export function reserve(darazStock, reserved) {
  return Math.max(0, darazStock - reserved)
}

/**
 * Units of one shop's vendor orders that Daraz does not know about: placed in the last RESERVE_DAYS, neither
 * cancelled nor returned (both put the units back), and not yet marked "I have updated Daraz". One row per
 * product id and variant id (null for a product with no variants). $n: the shop id.
 * created_at is stored as UTC without a zone, so it is compared with UTC now, whatever the session's zone.
 */
export function reservedSql(n) {
  return `SELECT oi.product_id, oi.variant_id, SUM(oi.quantity) AS reserved
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       JOIN vendor_orders vo ON vo.order_id = o.id
      WHERE o.shop_id = $${n} AND vo.shop_id = $${n}
        AND o.created_at > (now() AT TIME ZONE 'UTC') - interval '${RESERVE_DAYS} days'
        AND vo.stage NOT IN ('CANCELLED', 'RETURNED')
        AND vo.daraz_stock_at IS NULL
      GROUP BY oi.product_id, oi.variant_id`
}

export const RESERVED_SQL = reservedSql(1)

/** One row, ok: true once the selling schema is pushed (vendor_orders and the sold-out column arrive in the same
 *  push). Before that a vendor run uses the statements it always had. */
export const SELLING_SCHEMA_SQL = `SELECT to_regclass('vendor_orders') IS NOT NULL AS ok`

/**
 * The two stock statements of a vendor shop, each one statement (the reservation is read inside it, so there
 * is no read-then-write; an order placed during the run takes no lock the run holds). A product is reserved
 * for every unit of it sold here, a variant for the units of that variant. A product the seller marked sold
 * out on the website, and its variants, are written as 0 whatever Daraz says.
 *   shopWhere  the shop's predicate over `p.`, its shop being parameter $n
 *   $1, $2     the SKUs and Daraz's quantities, as in the house statements
 */
export function vendorStockSql(shopWhere, n) {
  const reserved = reservedSql(n)
  return {
    products: `WITH r AS (${reserved}),
     t AS (
       SELECT p.id, CASE WHEN p.sold_out_here_at IS NOT NULL THEN 0 ELSE GREATEST(0, d.stock - COALESCE(rp.reserved, 0)) END AS stock
         FROM unnest($1::text[], $2::int[]) AS d(sku, stock)
         JOIN products p ON p.sku = d.sku
         LEFT JOIN (SELECT product_id, SUM(reserved) AS reserved FROM r GROUP BY product_id) rp ON rp.product_id = p.id
        WHERE ${shopWhere})
UPDATE products p SET stock = t.stock, track_inventory = true, updated_at = now()
  FROM t
 WHERE p.id = t.id AND (p.stock <> t.stock OR NOT p.track_inventory)`,
    variants: `WITH r AS (${reserved}),
     t AS (
       SELECT v.id, CASE WHEN p.sold_out_here_at IS NOT NULL THEN 0 ELSE GREATEST(0, d.stock - COALESCE(rv.reserved, 0)) END AS stock
         FROM unnest($1::text[], $2::int[]) AS d(sku, stock)
         JOIN product_variants v ON v.sku = d.sku
         JOIN products p ON p.id = v.product_id
         LEFT JOIN (SELECT variant_id, SUM(reserved) AS reserved FROM r WHERE variant_id IS NOT NULL GROUP BY variant_id) rv ON rv.variant_id = v.id
        WHERE ${shopWhere})
UPDATE product_variants v SET stock = t.stock
  FROM t
 WHERE v.id = t.id AND v.stock <> t.stock`,
  }
}
