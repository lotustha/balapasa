// SQL writes shared by the bulk import and the daily sync. `db` is a connected pg client inside a transaction.
import { createId } from '@paralleldrive/cuid2'
import { applyBlocks } from './blocks.mjs'

export const SUPPLIER_NAME = 'Daraz TrendWave'
export const slugify = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

export async function ensureSupplier(db) {
  const found = (await db.query('SELECT id FROM suppliers WHERE name = $1', [SUPPLIER_NAME])).rows[0]
  if (found) return found.id
  return (await db.query(
    `INSERT INTO suppliers (id, name, is_active, created_at, updated_at) VALUES ($1, $2, true, now(), now()) RETURNING id`,
    [createId(), SUPPLIER_NAME])).rows[0].id
}

export async function insertOptions(db, productId, options) {
  for (const [position, o] of options.entries()) {
    await db.query('INSERT INTO product_options (id, product_id, name, position, "values") VALUES ($1,$2,$3,$4,$5)',
      [createId(), productId, o.name, position, o.values])
  }
}

// Daraz's own id out of a SKU the catalog job made (DZ-<id>); null for any other SKU.
const darazId = sku => (/^DZ-[0-9]+$/.test(String(sku ?? '')) ? String(sku).slice(3) : null)

// Daraz SKU ids are unique across the shop, so a variant that turns up under another product has moved there.
// extra: { shopId, orUnowned, itemId }. With a shop, a variant only ever moves between products of that shop
// (orUnowned: or products with no shop, which are the house shop's); one held by another shop's product stays put.
// itemId is the Daraz item the SKU belongs to, which for a merged family is not the product's own.
// And only from a product the Daraz copy made (master 'DARAZ'): a variant of a product its seller made here stays put.
export async function insertVariant(db, productId, v, extra = {}) {
  const params = [createId(), productId, v.title, v.sku, v.price, v.stock, v.image, JSON.stringify(v.options), darazId(v.sku), extra.itemId ?? null]
  let sameShop = ''
  if (extra.shopId) {
    params.push(extra.shopId)
    sameShop = `
     WHERE EXISTS (SELECT 1 FROM products o WHERE o.id = product_variants.product_id AND (o.shop_id = $11${extra.orUnowned ? ' OR o.shop_id IS NULL' : ''}) AND o.master = 'DARAZ')`
  }
  await db.query(
    `INSERT INTO product_variants (id, product_id, title, sku, price, stock, image, options, is_active, created_at, daraz_sku_id, daraz_item_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,now(),$9,$10)
     ON CONFLICT (sku) DO UPDATE SET product_id = EXCLUDED.product_id, title = EXCLUDED.title, price = EXCLUDED.price,
       image = EXCLUDED.image, options = EXCLUDED.options, is_active = true, attached_at = now() AT TIME ZONE 'UTC',
       daraz_sku_id = COALESCE(product_variants.daraz_sku_id, EXCLUDED.daraz_sku_id),
       daraz_item_id = COALESCE(EXCLUDED.daraz_item_id, product_variants.daraz_item_id)${sameShop}`,
    params)
}

// extra: { shopId, orUnowned, contentHash, itemIdOf }. No shopId = a product with no shop: the bulk import, and a
// house run on a database that has no house shop yet. itemIdOf(variantSku) → the Daraz item that SKU belongs to.
// master is written as 'DARAZ' in the statement: a row this job makes is the Daraz copy's own, whatever the column's default.
export async function insertProduct(db, m, categoryId, supplierId, extra = {}) {
  const productId = createId()
  await db.query(
    `INSERT INTO products (id, name, slug, description, price, sale_price, sale_price_starts_at, sale_price_expires_at,
       stock, images, category_id, supplier_id, tags, is_active, track_inventory, brand, sku, weight, length, width, height, created_at, updated_at,
       shop_id, daraz_item_id, daraz_category_id, content_hash, master)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'{}',true,false,$13,$14,$15,$16,$17,$18,COALESCE($19, now()),now(),$20,$21,$22,$23,'DARAZ')`,
    [productId, m.name, m.slug, m.description, m.price, m.salePrice, m.salePriceStartsAt, m.salePriceExpiresAt,
      m.stock, m.images, categoryId, supplierId, m.brand, m.sku, m.weight, m.length, m.width, m.height, m.createdAt ?? null,
      extra.shopId ?? null, darazId(m.sku), m.darazCategoryId ?? null, extra.contentHash ?? null])
  await insertOptions(db, productId, m.options)
  for (const v of m.variants) {
    await insertVariant(db, productId, v, { shopId: extra.shopId, orUnowned: extra.orUnowned, itemId: extra.itemIdOf?.(v.sku) ?? darazId(m.sku) })
  }
  // A blacklisted item deleted and copied again comes back blocked. After the variants: a block can match through them.
  await applyBlocks(db, [productId])
  return productId
}
