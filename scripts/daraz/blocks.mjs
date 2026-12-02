// The admin blacklist as the Daraz jobs see it: the active product blocks, and the statements that keep
// products.blocked_at in step with them. Website writes only; this file never talks to Daraz.
//
// The SQL is a copy of src/lib/catalog/blacklist.ts (BLOCK_MATCH_SQL, RECONCILE_BLOCKED_SQL,
// APPLY_BLOCKS_SQL). catalog-rules.test.mjs holds the two copies equal.

// Whether product row `p` matches block row `b`: by product id, by sku, by Daraz item id, or through a
// variant's sku or item id.
const BLOCK_MATCH_SQL =
  '(p.id = b.product_id' +
  ' OR (b.sku IS NOT NULL AND p.sku = b.sku)' +
  ' OR p.daraz_item_id = ANY(b.daraz_item_ids)' +
  ' OR EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id' +
  ' AND (v.sku = b.sku OR v.daraz_item_id = ANY(b.daraz_item_ids))))'

/** [set, clear]: set blocked_at where an active block matches, clear it where none matches any more. */
export const RECONCILE_BLOCKED_SQL = [
  'UPDATE products p SET blocked_at = b.created_at FROM product_blocks b' +
  ` WHERE b.lifted_at IS NULL AND p.blocked_at IS NULL AND ${BLOCK_MATCH_SQL}`,
  'UPDATE products p SET blocked_at = NULL WHERE p.blocked_at IS NOT NULL' +
  ` AND NOT EXISTS (SELECT 1 FROM product_blocks b WHERE b.lifted_at IS NULL AND ${BLOCK_MATCH_SQL})`,
]

/** The set statement for freshly inserted products only ($1: their ids). */
export const APPLY_BLOCKS_SQL = `${RECONCILE_BLOCKED_SQL[0]} AND p.id = ANY($1::text[])`

/** The active blocks, each with the vendor of the shop it was placed in (null for a product with no shop). */
export async function loadActiveBlocks(db) {
  const rows = (await db.query(
    `SELECT b.id, b.sku, b.daraz_item_ids, b.seller_skus, b.product_name, b.content_hash, s.vendor_id
       FROM product_blocks b LEFT JOIN shops s ON s.id = b.shop_id
      WHERE b.lifted_at IS NULL
      ORDER BY b.created_at, b.id`)).rows
  return rows.map(r => ({
    id: r.id, sku: r.sku ?? null, darazItemIds: (r.daraz_item_ids ?? []).map(String),
    sellerSkus: (r.seller_skus ?? []).map(String), vendorId: r.vendor_id ?? null,
    productName: r.product_name ?? null, contentHash: r.content_hash ?? null,
  }))
}

/** mirrors: [{ blockId, itemIds }]. Adds a TW- mirror copy's item ids to its block, once each, so the reconcile
 *  hides a copy whose row is already on the site. A local write, never a Daraz call. */
export async function addMirrorItemIds(db, mirrors) {
  for (const m of mirrors) {
    if (!m.itemIds.length) continue
    await db.query(
      'UPDATE product_blocks SET daraz_item_ids = ARRAY(SELECT DISTINCT unnest(daraz_item_ids || $2::text[])) WHERE id = $1 AND lifted_at IS NULL',
      [m.blockId, m.itemIds])
  }
}

/** Both reconcile statements, in order. within: { sql, params }, a predicate over products p that limits
 *  them to some rows (the catalog run passes its shop); without it they cover every product. */
export async function reconcileBlocked(db, within = null) {
  const limit = within ? ` AND ${within.sql}` : ''
  await db.query(RECONCILE_BLOCKED_SQL[0] + limit, within?.params ?? [])
  await db.query(RECONCILE_BLOCKED_SQL[1] + limit, within?.params ?? [])
}

/** Sets blocked_at on these freshly inserted products when an active block matches them. Call it in the
 *  insert's transaction, after the variants, so a match through a variant counts. */
export async function applyBlocks(db, productIds) {
  if (!productIds.length) return
  await db.query(APPLY_BLOCKS_SQL, [productIds])
}

/** fills: [{ blockId, sellerSkus }]. Only a block that has none yet is written. */
export async function fillSellerSkus(db, fills) {
  for (const f of fills) {
    if (!f.sellerSkus.length) continue
    await db.query(`UPDATE product_blocks SET seller_skus = $2 WHERE id = $1 AND cardinality(seller_skus) = 0`, [f.blockId, f.sellerSkus])
  }
}
