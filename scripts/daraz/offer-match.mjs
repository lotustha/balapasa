// Store offers: which items of a platform shop's Daraz catalog are copies of house products, and the offer rows
// they become. Pure; the catalog job (catalog-lib.mjs) reads the house rows and writes the result.
//
// Bala Pasa's Daraz listings are copies of TrendWave's, and each copied SKU's SellerSku is TW-<TrendWave SkuId>
// (the convention the copy tool writes). Such an item is the same product as the house one, so it is never
// inserted as a product of its own: it becomes one offer per SKU on the house product. An item whose SKUs are not
// all TW- is an ordinary product of the shop. A TW- item that cannot be matched in full is not copied at all (and
// is named), so the store never shows a house product twice.

import { saleOf } from './map.mjs'

export const TW_SELLER_SKU = /^TW-(\d+)$/

/** Daraz's own figures for one SKU, read as mapProduct reads them: its price, and a sale running now. */
export const skuFigures = (sku, now) => ({ price: Number(sku.price), salePrice: saleOf(sku, now)?.salePrice ?? null })

// The SKUs mapProduct keeps (map.mjs): an active SKU with a price above 0, of an active item.
const sellableSkus = item => (item?.status === 'Active' ? (item.skus ?? []).filter(s => s.Status === 'active' && Number(s.price) > 0) : [])

const itemSku = item => `DZ-${item.item_id}`
const nameOf = item => String(item.attributes?.name_en || item.attributes?.name || '').trim()

/** A raw Daraz item → its sellable SKUs with the house SkuId each names, or null when the item has none or any of
 *  them is not TW-<digits> (exact, case and spaces included: the copy tool writes it so). */
export function twSkusOf(item) {
  const skus = sellableSkus(item)
  if (skus.length === 0) return null
  const out = []
  for (const s of skus) {
    const hit = TW_SELLER_SKU.exec(String(s.SellerSku ?? ''))
    if (!hit || s.SkuId == null || s.SkuId === '') return null
    out.push({ sku: s, sourceSkuId: hit[1] })
  }
  return out
}

/** raw → the house SkuIds the TW- items name: what the catalog job looks up among the house rows. */
export function sourceSkuIds(raw) {
  const ids = new Set()
  for (const item of raw) for (const t of twSkusOf(item) ?? []) ids.add(t.sourceSkuId)
  return [...ids]
}

/** The house rows the catalog job read → matchOffers's `house`. A variant's SkuId is its daraz_sku_id, or the
 *  digits of its SKU (DZ-<SkuId>, which every copied variant has, filled or not). A product's is daraz_sku_id.
 *    variants  [{ id, productId, sku, darazSkuId }]   products  [{ id, darazSkuId }] */
export function houseIndex(variants, products) {
  const v = new Map(), p = new Map()
  for (const row of variants) {
    const fromSku = /^DZ-(\d+)$/.exec(String(row.sku ?? ''))?.[1]
    for (const id of new Set([row.darazSkuId, fromSku].filter(Boolean).map(String))) v.set(id, { productId: row.productId, variantId: row.id })
  }
  for (const row of products) if (row.darazSkuId) p.set(String(row.darazSkuId), row.id)
  return { variants: v, products: p }
}

/**
 * The offers of one run. Pure.
 *   raw    Daraz's product list of the shop
 *   house  { variants: Map(houseSkuId → { productId, variantId }), products: Map(houseSkuId → productId) }:
 *          the house rows the TW- SkuIds name. A variant wins over a product (a product's own id can lag one run
 *          behind Daraz when it gains options).
 *   now       for the sales running (skuFigures)
 *   priceOf   ({ price, salePrice }) → { price, salePrice }: the website prices under the shop's rule
 * → { offers, unmatched, skus }
 *   offers     [{ itemSku, productId, variantId, sellerSku, darazItemId, darazSkuId, darazPrice, darazSalePrice,
 *              price, salePrice, stock }], one per sellable SKU of every item matched in full
 *   unmatched  [{ itemSku, name, reason }]: TW- items not copied
 *   skus       Set of the product SKUs (DZ-<item id>) of every TW- item, matched or not: none is a product here
 * An item is matched in full when every sellable SKU names a house row, all of one house product, and every
 * price comes out above 0.
 */
export function matchOffers(raw, house, { now, priceOf }) {
  const offers = [], unmatched = [], skus = new Set()
  for (const item of raw) {
    const tw = twSkusOf(item)
    // An item Daraz listed twice in one answer is one item: a second offer row for a SKU would fail the upsert.
    if (!tw || skus.has(itemSku(item))) continue
    skus.add(itemSku(item))
    const miss = reason => unmatched.push({ itemSku: itemSku(item), name: nameOf(item), reason })

    const targets = tw.map(t => {
      const v = house.variants.get(t.sourceSkuId)
      if (v) return { ...t, productId: v.productId, variantId: v.variantId }
      const p = house.products.get(t.sourceSkuId)
      return p ? { ...t, productId: p, variantId: null } : { ...t, productId: null }
    })
    const missing = targets.filter(t => !t.productId)
    if (missing.length) { miss(`no house product for ${missing.map(t => `TW-${t.sourceSkuId}`).join(', ')}`); continue }
    if (new Set(targets.map(t => t.productId)).size > 1) { miss('its SKUs name more than one house product'); continue }

    const rows = targets.map(t => {
      const daraz = skuFigures(t.sku, now)
      const site = priceOf(daraz)
      return {
        itemSku: itemSku(item),
        productId: t.productId,
        variantId: t.variantId,
        sellerSku: String(t.sku.SellerSku),
        darazItemId: String(item.item_id),
        darazSkuId: String(t.sku.SkuId),
        darazPrice: daraz.price,
        darazSalePrice: daraz.salePrice ?? null,
        price: site.price,
        salePrice: site.salePrice ?? null,
        stock: Math.max(0, Math.trunc(Number(t.sku.quantity)) || 0),
      }
    })
    const good = x => typeof x === 'number' && Number.isFinite(x) && x > 0
    if (rows.some(r => !good(r.price) || (r.salePrice != null && !good(r.salePrice)))) { miss('bad price'); continue }
    offers.push(...rows)
  }
  return { offers, unmatched, skus }
}

/** raw → { skuIds, stock }: every SKU's quantity for the stock-only run, 0 for one Daraz no longer sells. The
 *  statement only touches offer rows that exist, so the other SKUs of the answer change nothing. */
export function offerStock(raw) {
  const stock = new Map()
  for (const item of raw) {
    const sellable = new Set(sellableSkus(item))
    for (const s of item.skus ?? []) {
      if (s.SkuId == null || s.SkuId === '') continue
      stock.set(String(s.SkuId), sellable.has(s) ? Math.max(0, Math.trunc(Number(s.quantity)) || 0) : 0)
    }
  }
  return { skuIds: [...stock.keys()], stock: [...stock.values()] }
}
