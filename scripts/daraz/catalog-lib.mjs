// One shop's Daraz catalog copied onto the website: what daily-sync.mjs used to do for TrendWave alone,
// with the shop passed in. Used by daily-sync.mjs (the house shop) and catalog-sync.mjs (every other shop).
//
// This file never talks to Daraz. The two reads it needs (the product list and the category names) are
// handed in as functions, so a fixture run and every test give it functions that touch no network.
//
// Every statement here that reads or writes products names its shop:
//   a vendor shop       shop_id = <shop>
//   the house shop      a Daraz-copied SKU AND (shop_id = <house> OR shop_id IS NULL)
//   no house shop row   a Daraz-copied SKU AND shop_id IS NULL
// The house shop also owns every product made by hand in the admin, so its statements keep the SKU prefix
// test as well: scoped by shop alone they would hide, re-flag and untrack hand-made products.
// The one exception is the owners lookup, which must see other shops to find conflicts.
import { readFileSync } from 'node:fs'
import { createId } from '@paralleldrive/cuid2'
import { chooseFlags } from './flags.mjs'
import {
  blockedSkus, catalogGuard, contentHash, darazFigures, darazIds, darazRegularPrices, housePricing, mapDaraz, mapShop, planContent, planShop, sellerSkusOfRaw, shopControls,
  splitConflicts, vendorPricing, withoutBlocked, NOT_COPIED_BLOCKED,
} from './catalog-rules.mjs'
import { addMirrorItemIds, fillSellerSkus, loadActiveBlocks, reconcileBlocked } from './blocks.mjs'
import { cleanHtml } from './clean-html.mjs'
import { ensureSupplier, insertOptions, insertProduct, insertVariant, slugify } from './store.mjs'
import { SELLING_SCHEMA_SQL, vendorStockSql } from './stock-plan.mjs'
import { darazVideoOf, videoKey } from '../../src/lib/video/rules.mjs'
import { houseIndex, matchOffers, offerStock, sourceSkuIds } from './offer-match.mjs'

// ── The lock ─────────────────────────────────────────────────────────────────

/**
 * One catalog run per shop at a time. lockKey: the shop id, or 'house'. Not obtained: { locked: false }, and fn is not called.
 * A seller's price save takes the same lock for its transaction (shop-lock.mjs), so a run and a save never
 * interleave. `tries` above 1 asks again, `waitMs` apart: a save is short, and a run that gave up at once would
 * skip the shop's copy.
 */
export async function withShopLock(db, lockKey, fn, { tries = 1, waitMs = 10_000, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  let got = false
  for (let i = 0; i < tries && !got; i++) {
    if (i > 0) await sleep(waitMs)
    got = Boolean((await db.query(`SELECT pg_try_advisory_lock(hashtext('daraz-catalog:' || $1)) AS locked`, [lockKey])).rows[0]?.locked)
  }
  if (!got) return { locked: false }
  try {
    return { locked: true, result: await fn() }
  } finally {
    await db.query(`SELECT pg_advisory_unlock(hashtext('daraz-catalog:' || $1))`, [lockKey])
  }
}

// ── Reading a catalog from a file ────────────────────────────────────────────

/** The two Daraz reads, answered from a fixture file: { products: [...], categoryPaths: { id: [names] } }. */
export function fixtureReads(file) {
  const data = JSON.parse(readFileSync(file, 'utf8'))
  const products = Array.isArray(data) ? data : data.products ?? []
  const paths = new Map(Object.entries(data.categoryPaths ?? {}))
  return { fetchRaw: async () => products, fetchPaths: async () => paths }
}

// ── Which rows are this shop's ───────────────────────────────────────────────

// sql(alias, n): the predicate over a products row, its shop (if any) being parameter $n.
function scopeOf(shop) {
  const id = shop.shopId ?? null
  if (!shop.isHouse) {
    if (!id) throw new Error('A catalog run for a vendor shop needs a shop: its products are never left without one')
    return { params: [id], sql: (a, n) => `${a}shop_id = $${n}`, history: n => `shop_id = $${n}`, historyShop: id }
  }
  if (id) {
    return {
      params: [id],
      sql: (a, n) => `${a}sku LIKE 'DZ-%' AND (${a}shop_id = $${n} OR ${a}shop_id IS NULL)`,
      // Price history rows of the house shop carry no shop, as they did before shops existed.
      history: n => `(shop_id IS NULL OR shop_id = $${n})`,
      historyShop: null,
    }
  }
  return { params: [], sql: a => `${a}sku LIKE 'DZ-%' AND ${a}shop_id IS NULL`, history: () => `shop_id IS NULL`, historyShop: null }
}

/** Products with no shop that the catalog job made are the house shop's: give them to it. */
export async function claimUnowned(db, houseShopId) {
  return (await db.query(`UPDATE products SET shop_id = $1 WHERE shop_id IS NULL AND sku LIKE 'DZ-%'`, [houseShopId])).rowCount
}

async function loadExisting(db, scope) {
  const products = (await db.query(
    `SELECT id, sku, name, price, sale_price AS "salePrice", sale_price_expires_at AS "salePriceExpiresAt", is_active AS "isActive", content_hash AS "contentHash"
       FROM products WHERE ${scope.sql('', 1)}`, scope.params)).rows
  const variants = (await db.query(
    `SELECT v.id, v.product_id AS "productId", v.sku, v.price, v.is_active AS "isActive"
       FROM product_variants v JOIN products p ON p.id = v.product_id WHERE ${scope.sql('p.', 1)}`, scope.params)).rows
  const byProduct = new Map()
  for (const v of variants) (byProduct.get(v.productId) ?? byProduct.set(v.productId, []).get(v.productId)).push(v)
  return products.map(p => ({ ...p, variants: byProduct.get(p.id) ?? [] }))
}

// The shop's product price rules, stored Daraz figures and current prices (for MANUAL), read for housePricing
// and vendorPricing. Not part of loadExisting: the plan is made from that, and a rule is no part of a plan.
async function loadPricing(db, scope) {
  const products = (await db.query(
    `SELECT sku, price_rule AS "priceRule", price_rule_value AS "priceRuleValue", daraz_price AS "darazPrice", daraz_sale_price AS "darazSalePrice",
            price, sale_price AS "salePrice", sale_price_starts_at AS "salePriceStartsAt", sale_price_expires_at AS "salePriceExpiresAt"
       FROM products WHERE ${scope.sql('', 1)}`, scope.params)).rows
  const variants = (await db.query(
    `SELECT v.sku, p.sku AS "productSku", v.price, v.daraz_price AS "darazPrice", v.is_active AS "isActive"
       FROM product_variants v JOIN products p ON p.id = v.product_id WHERE ${scope.sql('p.', 1)}`, scope.params)).rows
  return { products, variants }
}

// A seller shop's rule as its row holds it now. The shop object a run is handed was read before the run began
// (catalog-sync.mjs lists every shop first, and Daraz's answer can take minutes), and a seller may have saved a
// rule since. Read under the shop's lock, which a rule save also takes, so the rule planned with is the saved one.
async function freshShopRule(db, shop) {
  if (shop.isHouse || !shop.shopId) return shop
  const row = (await db.query(
    `SELECT price_rule AS "priceRule", price_percent AS "pricePercent", price_amount AS "priceAmount" FROM shops WHERE id = $1`, [shop.shopId])).rows[0]
  return row ? { ...shop, priceRule: row.priceRule ?? null, pricePercent: Number(row.pricePercent) || 0, priceAmount: row.priceAmount ?? null } : shop
}

// Daraz's own prices of this run (darazFigures), one statement per table. Written after the plan commits, so a
// product inserted by this run has its row.
async function storeDarazFigures(db, scope, figures) {
  const { products, variants } = figures
  await db.query(
    `UPDATE products p SET daraz_price = d.price, daraz_sale_price = d.sale, daraz_price_at = now()
       FROM unnest($1::text[], $2::float8[], $3::float8[]) AS d(sku, price, sale)
      WHERE p.sku = d.sku AND ${scope.sql('p.', 4)}`,
    [products.map(p => p.sku), products.map(p => p.price), products.map(p => p.salePrice), ...scope.params])
  await db.query(
    `UPDATE product_variants v SET daraz_price = d.price, daraz_regular_price = d.regular
       FROM unnest($1::text[], $2::float8[], $3::float8[]) AS d(sku, price, regular), products p
      WHERE v.sku = d.sku AND p.id = v.product_id AND ${scope.sql('p.', 4)}`,
    [variants.map(v => v.sku), variants.map(v => v.price), variants.map(v => v.regularPrice ?? null), ...scope.params])
}

// Who already holds the SKUs of this Daraz answer, in any shop. A product with no shop is the house shop's.
// A banned shop's rows are never moved out of it (splitConflicts reads shopBanned).
async function loadOwners(db, mapped) {
  const skus = [...new Set(mapped.flatMap(m => [m.sku, ...(m.variants ?? []).map(v => v.sku)]))]
  const owners = new Map()
  if (skus.length === 0) return owners
  const products = (await db.query(
    `SELECT p.id, p.sku, p.shop_id, s.vendor_id, s.name AS shop_name, s.status AS shop_status, c.status AS connection_status, c.seller_id,
            s.banned_at IS NOT NULL AS shop_banned
       FROM products p
       LEFT JOIN shops s ON s.id = p.shop_id
       LEFT JOIN daraz_connections c ON c.shop_id = s.id
      WHERE p.sku = ANY($1)`, [skus])).rows
  const variants = (await db.query(
    `SELECT p.id, v.sku, p.shop_id, s.vendor_id, s.name AS shop_name, s.status AS shop_status, c.status AS connection_status, c.seller_id,
            s.banned_at IS NOT NULL AS shop_banned
       FROM product_variants v
       JOIN products p ON p.id = v.product_id
       LEFT JOIN shops s ON s.id = p.shop_id
       LEFT JOIN daraz_connections c ON c.shop_id = s.id
      WHERE v.sku = ANY($1)`, [skus])).rows
  for (const r of [...products, ...variants]) {
    owners.set(r.sku, {
      productId: r.id, shopId: r.shop_id ?? null, vendorId: r.vendor_id ?? null, shopName: r.shop_name ?? null,
      shopStatus: r.shop_status ?? null, connectionStatus: r.connection_status ?? null, sellerId: r.seller_id ?? null,
      shopBanned: Boolean(r.shop_banned),
    })
  }
  return owners
}

// New products land in their Daraz top-level category, matching how the catalog was imported.
async function categoryFor(db, darazCategoryId, fetchPaths, cache) {
  const mapped = (await db.query(`SELECT category_id FROM category_mappings WHERE source = 'daraz' AND external_id = $1`, [darazCategoryId])).rows[0]
  if (mapped) return mapped.category_id
  cache.paths ??= await fetchPaths()
  const path = cache.paths.get(darazCategoryId)
  const top = path?.[0] ?? 'Other'
  let cat = (await db.query('SELECT id FROM categories WHERE slug = $1', [slugify(top)])).rows[0]
  if (!cat) cat = (await db.query('INSERT INTO categories (id, name, slug) VALUES ($1,$2,$3) RETURNING id', [createId(), top, slugify(top)])).rows[0]
  await db.query(
    `INSERT INTO category_mappings (id, source, external_name, external_id, category_id) VALUES ($1, 'daraz', $2, $3, $4) ON CONFLICT (source, external_name) DO NOTHING`,
    [createId(), `${path?.at(-1) ?? top} #${darazCategoryId}`, darazCategoryId, cat.id])
  return cat.id
}

async function logPrice(db, scope, c, status) {
  if (status === 'HELD') {
    const dup = (await db.query(
      `SELECT 1 FROM price_history WHERE sku = $1 AND status IN ('HELD', 'REJECTED') AND new_price = $2 AND new_sale_price IS NOT DISTINCT FROM $3 AND ${scope.history(4)} LIMIT 1`,
      [c.sku, c.new.price, c.new.salePrice, ...scope.params])).rows[0]
    if (dup) return
  }
  await db.query(
    `INSERT INTO price_history (id, product_id, sku, name, old_price, new_price, old_sale_price, new_sale_price, change_percent, status, source, created_at, shop_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'daraz-sync',now(),$11)`,
    [createId(), c.id, c.sku, c.name, c.old.price, c.new.price, c.old.salePrice, c.new.salePrice, c.changePercent, status, scope.historyShop])
}

const money = p => (p.salePrice != null ? `${p.salePrice} (was ${p.price})` : `${p.price}`)

// "New" and "featured" on the homepage are derived from the catalog each day (see flags.mjs), for every
// shop by the same rule, each over its own active products.
// Listing dates are copied from Daraz so "newly added" follows the seller's order, not the import's.
async function refreshFlags(db, scope, mapped) {
  const listedAt = new Map(mapped.filter(m => m.createdAt).map(m => [m.sku, m.createdAt]))
  const rows = (await db.query(
    `SELECT id, sku, category_id AS "categoryId", price, sale_price AS "salePrice", view_count AS "viewCount", stock,
            is_new AS "isNew", is_featured AS "isFeatured", created_at AS "createdAt"
       FROM products WHERE ${scope.sql('', 1)} AND is_active AND blocked_at IS NULL`, scope.params)).rows
  let redated = 0
  for (const r of rows) {
    const d = listedAt.get(r.sku)
    if (d && Math.abs(new Date(r.createdAt) - d) > 86_400_000) {
      await db.query('UPDATE products SET created_at = $1 WHERE id = $2', [d, r.id])
      r.createdAt = d
      redated++
    }
  }
  const { newIds, featuredIds } = chooseFlags(rows)
  const isNew = new Set(newIds), isFeatured = new Set(featuredIds)
  let changed = 0
  for (const r of rows) {
    const n = isNew.has(r.id), f = isFeatured.has(r.id)
    if (r.isNew !== n || r.isFeatured !== f) {
      await db.query('UPDATE products SET is_new = $1, is_featured = $2 WHERE id = $3', [n, f, r.id])
      changed++
    }
  }
  return { changed, redated }
}

// Website stock follows Daraz: products and variants take the Daraz quantity and become tracked, so
// what is sold out there is sold out here. Switched off, imported products go back to untracked
// (always orderable) rather than being left blocked by a stale figure.
// A vendor shop (reserve) writes Daraz's figure minus what was sold here and Daraz does not know about yet,
// and 0 for a product its seller marked sold out on the website (stock-plan.mjs), once the selling schema
// is pushed. The house shop's two statements below are the ones it always had.
async function syncStock(db, scope, mapped, follow, { reserve = false } = {}) {
  if (!follow) {
    return (await db.query(`UPDATE products SET track_inventory = false, updated_at = now() WHERE ${scope.sql('', 1)} AND track_inventory`, scope.params)).rowCount
  }
  const skus = [], qty = [], vSkus = [], vQty = []
  for (const m of mapped) {
    skus.push(m.sku); qty.push(Math.max(0, Math.trunc(m.stock) || 0))
    for (const v of m.variants ?? []) { vSkus.push(v.sku); vQty.push(Math.max(0, Math.trunc(v.stock) || 0)) }
  }
  const vendor = reserve && (await db.query(SELLING_SCHEMA_SQL)).rows[0]?.ok ? vendorStockSql(scope.sql('p.', 3), 3) : null
  const products = await db.query(vendor ? vendor.products :
    `UPDATE products p SET stock = d.stock, track_inventory = true, updated_at = now()
       FROM unnest($1::text[], $2::int[]) AS d(sku, stock)
      WHERE p.sku = d.sku AND ${scope.sql('p.', 3)} AND (p.stock <> d.stock OR NOT p.track_inventory)`, [skus, qty, ...scope.params])
  const variants = await db.query(vendor ? vendor.variants :
    `UPDATE product_variants v SET stock = d.stock
       FROM unnest($1::text[], $2::int[]) AS d(sku, stock), products p
      WHERE v.sku = d.sku AND p.id = v.product_id AND ${scope.sql('p.', 3)} AND v.stock <> d.stock`, [vSkus, vQty, ...scope.params])
  return products.rowCount + variants.rowCount
}

// Daraz's own ids, written wherever they are still empty. The leaf category cannot be worked out from a SKU,
// and a merged family's variants each belong to a different Daraz item.
// A product's own SKU id (one-SKU products only, map.mjs) follows Daraz rather than filling once: a product that
// gains options must stop carrying the id, which is then its variant's. Written only where it differs, so a run
// that changes nothing writes nothing.
async function fillDarazIds(db, scope, raw, mapped) {
  const ids = darazIds(raw, mapped)
  const skuIdOf = new Map(mapped.map(m => [m.sku, m.darazSkuId ?? null]))
  const products = await db.query(
    `UPDATE products p SET daraz_item_id = COALESCE(p.daraz_item_id, d.item), daraz_category_id = COALESCE(p.daraz_category_id, d.cat), daraz_sku_id = d.sku_id
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS d(sku, item, cat, sku_id)
      WHERE p.sku = d.sku AND ${scope.sql('p.', 5)} AND (p.daraz_item_id IS NULL OR p.daraz_category_id IS NULL OR p.daraz_sku_id IS DISTINCT FROM d.sku_id)`,
    [ids.products.map(p => p.sku), ids.products.map(p => p.itemId), ids.products.map(p => p.categoryId), ids.products.map(p => skuIdOf.get(p.sku) ?? null), ...scope.params])
  const variants = await db.query(
    `UPDATE product_variants v SET daraz_sku_id = COALESCE(v.daraz_sku_id, d.sku_id), daraz_item_id = COALESCE(v.daraz_item_id, d.item)
       FROM unnest($1::text[], $2::text[], $3::text[]) AS d(sku, item, sku_id), products p
      WHERE v.sku = d.sku AND p.id = v.product_id AND ${scope.sql('p.', 4)} AND (v.daraz_sku_id IS NULL OR v.daraz_item_id IS NULL)`,
    [ids.variants.map(v => v.sku), ids.variants.map(v => v.itemId), ids.variants.map(v => v.skuId), ...scope.params])
  return products.rowCount + variants.rowCount
}

// A product's video on Daraz (the `video` attribute, when it is an address on a Daraz host): its address is
// written on the product and the product is marked QUEUED, for video-copy-lib.mjs to download and convert
// after the run. Only where the address is new, so an unchanged video is never downloaded twice; and never
// over a video somebody set by hand (video_url without video_source) or an upload still being converted.
// Taken from the raw answer: a merged family carries the video of the item it is named after.
async function queueVideos(db, scope, raw) {
  const named = raw.map(p => ({ sku: `DZ-${p.item_id}`, video: darazVideoOf(p) })).filter(v => v.video)
  const wanted = named.filter(v => v.video.url)
  if (wanted.length === 0) return { queued: 0, unread: named.length }
  // The addresses are compared without their query string (videoKey): Daraz signs its media
  // addresses, and a new signature on the same file is not a new video. REMOVED: taken off by
  // hand, and never brought back.
  const res = await db.query(
    `UPDATE products p SET video_source = d.url, video_status = 'QUEUED', video_attempts = 0, video_attempt_at = NULL
       FROM unnest($1::text[], $2::text[], $3::text[]) AS d(sku, url, key)
      WHERE p.sku = d.sku AND ${scope.sql('p.', 4)}
        AND split_part(COALESCE(p.video_source, ''), '?', 1) IS DISTINCT FROM d.key
        AND p.video_status IS DISTINCT FROM 'REMOVED'
        AND (p.video_url IS NULL OR p.video_source IS NOT NULL) AND p.video_pending IS NULL`,
    [wanted.map(v => v.sku), wanted.map(v => v.video.url), wanted.map(v => videoKey(v.video.url)), ...scope.params])
  return { queued: res.rowCount, unread: named.length - wanted.length }
}

// ── Store offers ─────────────────────────────────────────────────────────────
// A platform shop other than the house shop (Bala Pasa) lists copies of house listings on Daraz. Those are offers
// on the house products (offer-match.mjs), never products of the shop. An outside seller's TW- SKUs are its own
// business: its run is not touched.

const offersShop = shop => Boolean(shop.isPlatform) && !shop.isHouse

// The table comes with a deploy's schema push. Until it is there a run writes no offer, and still copies none of
// the TW- items as products.
const OFFERS_TABLE_SQL = `SELECT to_regclass('public.product_offers') IS NOT NULL AS ok`

// The house rows the TW- SkuIds name: variants by their Daraz SKU id or their SKU, products by their own SKU id.
// Scoped as the house run scopes its own rows.
async function loadHouseRows(db, houseShopId, ids) {
  if (ids.length === 0) return houseIndex([], [])
  const house = scopeOf({ isHouse: true, shopId: houseShopId })
  const variants = (await db.query(
    `SELECT v.id, v.product_id AS "productId", v.sku, v.daraz_sku_id AS "darazSkuId"
       FROM product_variants v JOIN products p ON p.id = v.product_id
      WHERE (v.daraz_sku_id = ANY($1::text[]) OR v.sku = ANY($2::text[])) AND ${house.sql('p.', 3)}`,
    [ids, ids.map(id => `DZ-${id}`), ...house.params])).rows
  const products = (await db.query(
    `SELECT p.id, p.daraz_sku_id AS "darazSkuId" FROM products p WHERE p.daraz_sku_id = ANY($1::text[]) AND ${house.sql('p.', 2)}`,
    [ids, ...house.params])).rows
  return houseIndex(variants, products)
}

// The offers of this run, priced by the shop's rule (margin: vendorPricing's). A SKU has no product row here, so
// no product rule can apply: reprice falls to the shop's.
async function planOffers(db, shop, raw, margin, now) {
  const ready = Boolean((await db.query(OFFERS_TABLE_SQL)).rows[0]?.ok)
  const house = ready ? await loadHouseRows(db, shop.houseShopId ?? null, sourceSkuIds(raw)) : houseIndex([], [])
  const priceOf = d => {
    const r = margin.reprice({ sku: '', price: d.price, salePrice: d.salePrice, salePriceStartsAt: null, salePriceExpiresAt: null, variants: [] })
    return { price: r.price, salePrice: r.salePrice }
  }
  const found = matchOffers(raw, house, { now, priceOf })
  return ready ? { ready, ...found } : { ready, offers: [], unmatched: [], skus: found.skus }
}

// One upsert, after the plan commits. is_active is the admin's switch and is set only on a new row. An offer of
// this shop that Daraz no longer lists drops to stock 0, so it cannot be bought and comes back when Daraz does.
async function writeOffers(db, shopId, offers) {
  const col = k => offers.map(o => o[k])
  const written = offers.length === 0 ? 0 : (await db.query(
    `INSERT INTO product_offers (id, product_id, variant_id, shop_id, seller_sku, daraz_item_id, daraz_sku_id, daraz_price, daraz_sale_price,
                                 price, sale_price, stock, is_active, created_at, updated_at)
     SELECT d.id, d.product_id, d.variant_id, $12, d.seller_sku, d.item, d.sku_id, d.daraz_price, d.daraz_sale, d.price, d.sale, d.stock, true, now(), now()
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::float8[], $8::float8[], $9::float8[], $10::float8[], $11::int[])
         AS d(id, product_id, variant_id, seller_sku, item, sku_id, daraz_price, daraz_sale, price, sale, stock)
     ON CONFLICT (shop_id, daraz_sku_id) DO UPDATE SET product_id = EXCLUDED.product_id, variant_id = EXCLUDED.variant_id,
       seller_sku = EXCLUDED.seller_sku, daraz_item_id = EXCLUDED.daraz_item_id, daraz_price = EXCLUDED.daraz_price,
       daraz_sale_price = EXCLUDED.daraz_sale_price, price = EXCLUDED.price, sale_price = EXCLUDED.sale_price, stock = EXCLUDED.stock, updated_at = now()
     WHERE (product_offers.product_id, product_offers.variant_id, product_offers.seller_sku, product_offers.daraz_item_id, product_offers.daraz_price,
            product_offers.daraz_sale_price, product_offers.price, product_offers.sale_price, product_offers.stock)
           IS DISTINCT FROM (EXCLUDED.product_id, EXCLUDED.variant_id, EXCLUDED.seller_sku, EXCLUDED.daraz_item_id, EXCLUDED.daraz_price,
            EXCLUDED.daraz_sale_price, EXCLUDED.price, EXCLUDED.sale_price, EXCLUDED.stock)`,
    [offers.map(() => createId()), col('productId'), col('variantId'), col('sellerSku'), col('darazItemId'), col('darazSkuId'),
      col('darazPrice'), col('darazSalePrice'), col('price'), col('salePrice'), col('stock'), shopId])).rowCount
  const gone = (await db.query(
    `UPDATE product_offers SET stock = 0, updated_at = now() WHERE shop_id = $1 AND stock <> 0 AND NOT (daraz_sku_id = ANY($2::text[]))`,
    [shopId, col('darazSkuId')])).rowCount
  return written + gone
}

// The run summary's lines about offers.
function offerLines(run, blockedItems) {
  if (!run.ready) return run.skus.size ? [`store offers: the product_offers table is not there yet, so ${run.skus.size} copies of house listings were not copied`] : []
  if (!run.skus.size) return []
  const items = new Set(run.offers.map(o => o.itemSku)).size
  const lines = [`store offers: ${run.offers.length} SKUs of ${items} copies of house listings | not copied: ${run.unmatched.length + blockedItems.length}`]
  for (const u of run.unmatched.slice(0, 20)) lines.push(`  NOT COPIED  ${u.name.slice(0, 70)}: ${u.reason}`)
  if (run.unmatched.length > 20) lines.push(`  and ${run.unmatched.length - 20} more copies with no house product`)
  for (const name of blockedItems) lines.push(`  NOT COPIED  ${name.slice(0, 70)}: ${NOT_COPIED_BLOCKED}`)
  return lines
}

/** True for a mapped product the customer apps could not show: a price that is not a number above 0, a stock
 *  that is not a whole number, or a picture address that is not text. Checked on a vendor's new products. */
export function notCopyable(m) {
  const price = x => typeof x === 'number' && Number.isFinite(x) && x > 0
  const stock = x => Number.isInteger(x)
  if (!price(m.price) || !stock(m.stock)) return true
  if (m.salePrice != null && !price(m.salePrice)) return true
  if (!Array.isArray(m.images) || m.images.some(u => typeof u !== 'string')) return true
  return (m.variants ?? []).some(v => (v.price != null && !price(v.price)) || !stock(v.stock) || (v.image != null && typeof v.image !== 'string'))
}

/** What the last run did, on the shop's own row. A failure leaves the time of the last good copy alone: the
 *  "not copied for days" rule reads it. No shop id (a database without a house shop row): nothing to write. */
export async function recordShopResult(db, shopId, { status, note }) {
  if (!shopId) return
  const text = String(note ?? '').slice(0, 2000)
  if (status === 'OK') {
    await db.query(`UPDATE shops SET catalog_synced_at = now(), catalog_status = $2, catalog_note = $3 WHERE id = $1`, [shopId, status, text])
  } else {
    await db.query(`UPDATE shops SET catalog_status = $2, catalog_note = $3 WHERE id = $1`, [shopId, status, text])
  }
}

// ── A stock-only run ─────────────────────────────────────────────────────────

/**
 * Only the two stock statements, for a shop whose catalog is otherwise copied each morning: no product is
 * created, renamed, repriced, hidden or shown, and the shop's "last copied" time is left alone. Call it holding
 * the shop's lock (withShopLock). Same reads as syncShopCatalog. → { status: 'OK', changed, lines }.
 */
export async function syncShopStock(db, shop, { controls, dryRun = false, fetchRaw, now = new Date() }) {
  const scope = scopeOf(shop)
  const switches = shopControls(controls, shop)
  const stamp = `${dryRun ? '(dry run) ' : ''}${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`
  const lines = [`Daraz stock ${shop.slug} ${stamp}`]
  if (!switches.websiteStock) {
    lines.push('website stock is switched off for this shop: nothing done')
    return { status: 'OK', changed: 0, lines }
  }
  const raw = await fetchRaw(shop)
  const mapped = mapShop(raw, shop, now)
  lines.push(`Daraz: ${mapped.length} sellable products`)
  if (dryRun) return { status: 'OK', changed: 0, lines }
  let changed = await syncStock(db, scope, mapped, true, { reserve: !shop.isHouse })
  lines.push(`stock updated on ${changed} products and variants`)
  // A store offer's stock follows Daraz between catalog runs as a product's does.
  if (offersShop(shop) && (await db.query(OFFERS_TABLE_SQL)).rows[0]?.ok) {
    const { skuIds, stock } = offerStock(raw)
    const offers = (await db.query(
      `UPDATE product_offers o SET stock = d.stock, updated_at = now()
         FROM unnest($1::text[], $2::int[]) AS d(sku_id, stock)
        WHERE o.shop_id = $3 AND o.daraz_sku_id = d.sku_id AND o.stock <> d.stock`, [skuIds, stock, shop.shopId])).rowCount
    if (offers) lines.push(`stock updated on ${offers} store offers`)
    changed += offers
  }
  return { status: 'OK', changed, lines }
}

// ── The run ──────────────────────────────────────────────────────────────────

/**
 * Copies one shop's Daraz catalog. Call it holding the shop's lock (withShopLock).
 *   shop      { shopId, vendorId, sellerId, slug, name, isHouse, pricePercent, priceRule, priceAmount, catalogSync, houseShopId }
 *   fetchRaw  (shop) → Daraz's product list for the shop
 *   fetchPaths () → Map from Daraz category id to its path of names
 * → { status: 'OK', changed, lines, conflicts, moved }. Throws on failure, having written nothing of the plan.
 */
export async function syncShopCatalog(db, shop, { controls, dryRun = false, applyHeld = false, acceptShrink = false, fetchRaw, fetchPaths, now = new Date() }) {
  const isHouse = Boolean(shop.isHouse)
  const shopId = shop.shopId ?? null
  const scope = scopeOf(shop)
  const switches = shopControls(controls, shop)

  if (isHouse && shopId && !dryRun) await claimUnowned(db, shopId)

  const raw = await fetchRaw(shop)
  // Daraz's own figures, before any price rule: the rule is applied in the plan (housePricing, vendorPricing).
  const all = mapDaraz(raw, shop, now)

  // Who owns what comes before any planning. A product held by another shop is never planned; the one case that
  // can be proved (the same vendor's retired shop on the same Daraz account) is moved here first.
  const owners = await loadOwners(db, all)
  const split = splitConflicts(all, owners, { shopId, vendorId: shop.vendorId ?? null, sellerId: shop.sellerId ?? null, houseShopId: isHouse ? shopId : shop.houseShopId ?? null })
  const moveLines = []
  let moved = 0
  for (const mv of split.move) {
    const from = [...owners.values()].find(o => o.productId === mv.productId)?.shopName ?? 'another shop'
    if (dryRun) { moveLines.push(`  WOULD MOVE  ${mv.name.slice(0, 70)}: from ${from}`); continue }
    await db.query('BEGIN')
    try {
      await db.query(`UPDATE products SET shop_id = $1, updated_at = now() WHERE id = $2 AND shop_id = $3`, [shopId, mv.productId, mv.fromShopId])
      await db.query('COMMIT')
    } catch (err) {
      await db.query('ROLLBACK')
      throw err
    }
    moved++
    moveLines.push(`  MOVED  ${mv.name.slice(0, 70)}: from ${from}`)
  }
  // The admin blacklist. Only creation is skipped: a blocked product is not added to skip, so a row already on
  // the site follows Daraz as any other and stays hidden by blocked_at.
  const itemOfSku = new Map(darazIds(raw, all).variants.map(v => [v.sku, v.itemId]))
  const blocks = await loadActiveBlocks(db)
  const match = blockedSkus(all, blocks, itemOfSku, sellerSkusOfRaw(raw), shop.vendorId ?? null)
  const skip = new Set([...split.conflicts.map(c => c.sku), ...(dryRun ? split.move.map(m => m.sku) : [])])

  const existing = await loadExisting(db, scope)
  const activeOnSite = existing.filter(e => e.isActive).length

  // The guard counts everything Daraz returned, conflicts included: a shop in conflict has not shrunk.
  const refusal = catalogGuard(all.length, activeOnSite, { isHouse, acceptShrink })
  if (refusal) {
    throw new Error(isHouse ? refusal : `${refusal}. If the shop really shrank, run once: node scripts/daraz/catalog-sync.mjs --shop ${shop.slug} --accept-shrink`)
  }

  // The house shop's margin over Daraz (margin.mjs). With no default and no product rules, reprice changes nothing
  // and noHold is empty: the plan is today's.
  // A seller's shop: its own rule (shop-rule.mjs) and each product's own rule. A shop still on its old percent,
  // with no product rules, is priced by applyPriceRule as every run before priced it.
  // Both are read here, after Daraz has answered and just before the plan, never earlier: a rule or a typed
  // price saved while this run waited for Daraz is the one it plans with. The saves take this shop's lock
  // (shop-lock.mjs), so none can land between these reads and the prices written below.
  const ruled = await freshShopRule(db, shop)
  const pricing = await loadPricing(db, scope)
  const margin = isHouse
    ? housePricing(all, pricing, { mode: controls.marginMode ?? 'NONE', value: controls.marginValue ?? 0 })
    : vendorPricing(all, pricing, ruled)
  // Store offers. Every copy of a house listing is set aside before the plan, matched or not, so nothing below
  // creates, hides, restocks, reprices, ids or queues a video for it: mapped and ownRaw leave it out. The offers
  // are written after the plan commits. A blocked copy becomes no offer.
  const offerRun = offersShop(shop) ? await planOffers(db, shop, raw, margin, now) : null
  for (const sku of offerRun?.skus ?? []) skip.add(sku)
  const blockedCopy = sku => match.blocked.has(sku) || match.lookalike.has(sku)
  const offers = offerRun ? offerRun.offers.filter(o => !blockedCopy(o.itemSku)) : []
  const blockedOffers = offerRun ? [...new Set(offerRun.offers.filter(o => blockedCopy(o.itemSku)).map(o => o.itemSku))].map(sku => all.find(m => m.sku === sku)?.name ?? sku) : []
  const ownRaw = offerRun?.skus.size ? raw.filter(p => !offerRun.skus.has(`DZ-${p.item_id}`)) : raw

  const { mapped, plan, off, full } = planShop(raw, existing, shop, controls, { applyHeld, now, skip, reprice: margin.reprice, noHold: margin.noHold })

  // A blacklisted product with no row on the site is never created again, for every shop, the house shop too.
  const unblocked = withoutBlocked(plan.create, match)
  // A vendor's new product that the apps could not show is left out and named. The house shop's are inserted as ever.
  const bad = isHouse ? [] : unblocked.create.filter(notCopyable)
  const create = bad.length ? unblocked.create.filter(m => !bad.includes(m)) : unblocked.create
  const content = isHouse ? [] : planContent(mapped, existing)

  const applied = plan.priceChanges.filter(c => !c.held)
  // Prices an admin rejected on the Daraz page stay unapplied and are not reported again.
  const rejected = new Set((await db.query(
    `SELECT sku, new_price, new_sale_price FROM price_history WHERE status = 'REJECTED' AND ${scope.history(1)}`, scope.params)).rows
    .map(r => `${r.sku}|${r.new_price}|${r.new_sale_price ?? ''}`))
  const held = plan.priceChanges.filter(c => c.held && !rejected.has(`${c.sku}|${c.new.price}|${c.new.salePrice ?? ''}`))
  const repriced = applied.filter(c => c.priceChanged)
  const redated = applied.filter(c => !c.priceChanged)
  const heldVariants = plan.variantChanges.flatMap(v => v.priceUpdates.filter(u => u.held).map(u => ({ ...u, name: v.name })))
  const variantEdits = plan.variantChanges.reduce((n, v) => n + v.priceUpdates.filter(u => !u.held).length + v.create.length + v.deactivate.length + v.reactivate.length, 0)

  const stamp = `${dryRun ? '(dry run) ' : ''}${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`
  const lines = [
    isHouse ? `Daraz sync ${stamp}` : `Daraz catalog ${shop.slug} ${stamp}`,
    `Daraz: ${all.length} sellable products | site: ${activeOnSite} active`,
    `price changes: ${repriced.length} applied, ${held.length + heldVariants.length} held | sale dates: ${redated.length} | new: ${create.length} | hidden: ${plan.deactivate.length} | restored: ${plan.reactivate.length} | variant edits: ${variantEdits}`,
    ...repriced.slice(0, 15).map(c => `  ${c.changePercent > 0 ? '+' : ''}${c.changePercent}%  ${c.name.slice(0, 60)}: ${money(c.old)} → ${money(c.new)}`),
    ...held.map(c => `  HELD ${c.changePercent > 0 ? '+' : ''}${c.changePercent}%  ${c.name.slice(0, 60)}: ${money(c.old)} → ${money(c.new)}`),
    ...heldVariants.map(u => `  HELD variant ${u.sku} of ${u.name.slice(0, 50)}: ${u.old ?? 'product price'} → ${u.new ?? 'product price'}`),
    ...create.slice(0, 10).map(m => `  NEW  ${m.name.slice(0, 70)} (${money(m)})`),
    ...plan.deactivate.slice(0, 10).map(d => `  HIDDEN  ${d.name.slice(0, 70)}`),
    ...moveLines,
    ...split.conflicts.map(c => `  NOT COPIED  ${c.name.slice(0, 70)}: already listed by another shop`),
    ...bad.map(m => `  NOT COPIED  ${m.name.slice(0, 70)}: bad price, stock or picture`),
    ...unblocked.lines,
    ...(offerRun ? offerLines(offerRun, blockedOffers) : []),
  ]

  if (off.length) lines.push(`switched off in settings, not done: ${off.join(', ')}`)
  if (margin.summary) lines.push(margin.summary)
  if (content.length) lines.push(`content refreshed on ${content.length} product${content.length === 1 ? '' : 's'}`)
  if (!isHouse && acceptShrink) lines.push('--accept-shrink was used: a much smaller catalog was accepted for this run')

  let offersChanged = 0
  if (!dryRun) {
    const newCategoryIds = new Map()
    const cache = {}
    for (const m of create) {
      if (!newCategoryIds.has(m.darazCategoryId)) newCategoryIds.set(m.darazCategoryId, await categoryFor(db, m.darazCategoryId, fetchPaths, cache))
    }
    // A variant only moves between products of this shop (store.mjs). With no house shop row there are no shops at all.
    const variantShop = { shopId, orUnowned: isHouse }

    await db.query('BEGIN')
    try {
      for (const c of applied) {
        await db.query(
          `UPDATE products SET price = $1, sale_price = $2, sale_price_starts_at = $3, sale_price_expires_at = $4, updated_at = now() WHERE id = $5`,
          [c.new.price, c.new.salePrice, c.new.salePriceStartsAt, c.new.salePriceExpiresAt, c.id])
        if (c.priceChanged) await logPrice(db, scope, c, 'APPLIED')
      }
      for (const c of held) await logPrice(db, scope, c, 'HELD')
      for (const d of plan.deactivate) await db.query('UPDATE products SET is_active = false, updated_at = now() WHERE id = $1', [d.id])
      for (const r of plan.reactivate) await db.query('UPDATE products SET is_active = true, updated_at = now() WHERE id = $1', [r.id])

      for (const vc of plan.variantChanges) {
        for (const u of vc.priceUpdates) if (!u.held) await db.query('UPDATE product_variants SET price = $1 WHERE id = $2', [u.new, u.id])
        for (const d of vc.deactivate) await db.query('UPDATE product_variants SET is_active = false WHERE id = $1', [d.id])
        for (const r of vc.reactivate) await db.query(`UPDATE product_variants SET is_active = true, attached_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [r.id])
        for (const v of vc.create) await insertVariant(db, vc.productId, v, { ...variantShop, itemId: itemOfSku.get(v.sku) })
        if (vc.structural) {
          // Option names are derived from the full set of values, so every variant's labels are rewritten with them.
          await db.query('DELETE FROM product_options WHERE product_id = $1', [vc.productId])
          await insertOptions(db, vc.productId, vc.options)
          for (const v of vc.all) {
            await db.query('UPDATE product_variants SET title = $1, options = $2, image = $3 WHERE sku = $4 AND product_id = $5',
              [v.title, JSON.stringify(v.options), v.image, v.sku, vc.productId])
          }
        }
      }

      if (create.length) {
        // The house shop's new products keep the "Daraz TrendWave" supplier; a vendor's have none.
        const supplierId = isHouse ? await ensureSupplier(db) : null
        for (const m of create) {
          // A vendor's description is somebody else's HTML: cleaned before it is stored. The hash is of the text as
          // Daraz sent it, so the next run compares like with like. The house shop's is stored as received.
          const row = isHouse ? m : { ...m, description: cleanHtml(m.description) }
          await insertProduct(db, row, newCategoryIds.get(m.darazCategoryId), supplierId, {
            ...variantShop, contentHash: isHouse ? null : contentHash(m), itemIdOf: sku => itemOfSku.get(sku),
          })
        }
      }
      await db.query('COMMIT')
    } catch (err) {
      await db.query('ROLLBACK')
      throw err
    }
    // For every shop: a rule saved later is applied at once from these figures, without asking Daraz.
    await storeDarazFigures(db, scope, darazFigures(all, mapped, full, pricing, { pricesApplied: switches.websitePrices, regular: darazRegularPrices(raw) }))
    if (offerRun?.ready) offersChanged = await writeOffers(db, shopId, offers)
  }

  if (!dryRun) {
    await fillSellerSkus(db, match.fills)
    await addMirrorItemIds(db, match.mirrors)
    // Like every statement here, the reconcile names the shop: this run keeps its own rows in step.
    await reconcileBlocked(db, { sql: scope.sql('p.', 1), params: scope.params })
    const stockChanges = await syncStock(db, scope, mapped, switches.websiteStock, { reserve: !isHouse })
    if (stockChanges) lines.push(switches.websiteStock ? `stock updated on ${stockChanges} products and variants` : `stock tracking switched off on ${stockChanges} products`)
    const flags = switches.homepageFlags ? await refreshFlags(db, scope, mapped) : { changed: 0, redated: 0 }
    if (flags.changed || flags.redated) lines.push(`homepage flags updated on ${flags.changed} products, listing dates aligned on ${flags.redated}`)
    await fillDarazIds(db, scope, ownRaw, mapped)
    // The video queue is an extra: a failure in it is logged and the copy of prices and stock stands.
    const videos = await queueVideos(db, scope, ownRaw).catch(err => { console.error(`video queue failed: ${err.message}`); return { queued: 0, unread: 0 } })
    if (videos.queued) lines.push(`videos to copy from Daraz: ${videos.queued}`)
    if (videos.unread) lines.push(`Daraz names a video on ${videos.unread} products, but not as an address on a Daraz host: not copied`)
    // Title, description, brand and pictures follow Daraz for a vendor shop. The slug never changes.
    for (const c of content) {
      await db.query(
        `UPDATE products SET name = $1, description = $2, brand = $3, images = $4, content_hash = $5, updated_at = now() WHERE id = $6`,
        [c.name, cleanHtml(c.description), c.brand, c.images, c.contentHash, c.id])
    }
    await recordShopResult(db, shopId, { status: 'OK', note: lines.join('\n') })
  }

  const changed = plan.priceChanges.length + heldVariants.length + create.length + plan.deactivate.length + plan.reactivate.length + variantEdits + content.length + moved + offersChanged
  return { status: 'OK', changed, lines, conflicts: split.conflicts, moved }
}
