// Store offers: which items of Bala Pasa's Daraz catalog are copies of house products, and the rows they become.
// Invented items in the 99200 range; the house ids they name are TrendWave-style 99000 SkuIds.
import test from 'node:test'
import assert from 'node:assert/strict'
import { TW_SELLER_SKU, houseIndex, matchOffers, offerStock, skuFigures, sourceSkuIds, twSkusOf } from './offer-match.mjs'
import { mapProduct } from './map.mjs'

const NOW = new Date('2026-12-01T00:00:00Z')
const sku = (SkuId, SellerSku, over = {}) => ({ SkuId, SellerSku, Status: 'active', price: 1000, special_price: 0, quantity: 5, saleProp: { color_family: `C${SkuId}` }, ...over })
const item = (item_id, skus, over = {}) => ({ item_id, status: 'Active', primary_category: 1, attributes: { name: `Item ${item_id}` }, images: ['https://img.example.invalid/a.jpg'], skus, ...over })

// The house rows: a product with options (two variants), a one-SKU product, and a merged family's member variant.
const HOUSE = houseIndex(
  [
    { id: 'v-red', productId: 'p-mug', sku: 'DZ-9900010001', darazSkuId: '9900010001' },
    { id: 'v-blue', productId: 'p-mug', sku: 'DZ-9900010002', darazSkuId: null }, // not filled yet: found by its SKU
    { id: 'v-fam', productId: 'p-case', sku: 'DZ-9900010015', darazSkuId: '9900010015' },
  ],
  [
    { id: 'p-board', darazSkuId: '9900010009' },
    { id: 'p-old', darazSkuId: '9900010001' }, // a product's id one run behind Daraz: the variant wins
  ])

const same = d => ({ price: d.price, salePrice: d.salePrice })
const match = (raw, priceOf = same) => matchOffers(raw, HOUSE, { now: NOW, priceOf })

test('the copy convention is exact', () => {
  for (const ok of ['TW-1', 'TW-9900010001']) assert.ok(TW_SELLER_SKU.test(ok), ok)
  for (const bad of ['tw-1', 'TW-', 'TW-12a', ' TW-1', 'TW-1 ', 'XTW-1', 'DZ-1']) assert.ok(!TW_SELLER_SKU.test(bad), bad)
})

test('an item is a copy only when every sellable SKU is TW-; inactive SKUs are not asked', () => {
  assert.deepEqual(twSkusOf(item(1, [sku(11, 'TW-5'), sku(12, 'TW-6')])).map(t => t.sourceSkuId), ['5', '6'])
  assert.equal(twSkusOf(item(1, [sku(11, 'TW-5'), sku(12, 'OWN-6')])), null, 'a mixed item is an ordinary product')
  assert.deepEqual(twSkusOf(item(1, [sku(11, 'TW-5'), sku(12, 'OWN-6', { Status: 'inactive' })])).map(t => t.sourceSkuId), ['5'])
  assert.equal(twSkusOf(item(1, [sku(11, 'TW-5')], { status: 'InActive' })), null)
  assert.equal(twSkusOf(item(1, [sku(11, 'TW-5', { price: 0 })])), null)
  assert.equal(twSkusOf(item(1, [sku(11, null)])), null)
})

test('the ids looked up are the house SkuIds of the copies only', () => {
  const raw = [item(1, [sku(11, 'TW-5'), sku(12, 'TW-6')]), item(2, [sku(21, 'OWN-1')]), item(3, [sku(31, 'TW-5')])]
  assert.deepEqual(sourceSkuIds(raw), ['5', '6'])
})

test('a copy of a product with options becomes one offer per SKU, on its variants', () => {
  const raw = [item(9920000001, [sku(9920010001, 'TW-9900010001', { quantity: 3 }), sku(9920010002, 'TW-9900010002', { price: 1100, quantity: 2.7 })])]
  const out = match(raw)
  assert.deepEqual(out.unmatched, [])
  assert.deepEqual([...out.skus], ['DZ-9920000001'])
  assert.deepEqual(out.offers, [
    { itemSku: 'DZ-9920000001', productId: 'p-mug', variantId: 'v-red', sellerSku: 'TW-9900010001', darazItemId: '9920000001', darazSkuId: '9920010001',
      darazPrice: 1000, darazSalePrice: null, price: 1000, salePrice: null, stock: 3 },
    { itemSku: 'DZ-9920000001', productId: 'p-mug', variantId: 'v-blue', sellerSku: 'TW-9900010002', darazItemId: '9920000001', darazSkuId: '9920010002',
      darazPrice: 1100, darazSalePrice: null, price: 1100, salePrice: null, stock: 2 },
  ])
})

test('a copy of a one-SKU product is an offer on the product; a family member\'s copy is one on its variant', () => {
  const out = match([item(9920000002, [sku(9920010003, 'TW-9900010009')]), item(9920000003, [sku(9920010004, 'TW-9900010015')])])
  assert.deepEqual(out.offers.map(o => [o.itemSku, o.productId, o.variantId]), [['DZ-9920000002', 'p-board', null], ['DZ-9920000003', 'p-case', 'v-fam']])
})

test('the one-SKU product id the house sync stores is the one a copy names', () => {
  // map.mjs gives darazSkuId for a one-SKU item and null when it has options.
  const one = mapProduct(item(9900000009, [sku(9900010009, 'OWN-1')]), NOW)
  const two = mapProduct(item(9900000001, [sku(9900010001, 'OWN-1'), sku(9900010002, 'OWN-2')]), NOW)
  assert.equal(one.darazSkuId, '9900010009')
  assert.equal(two.darazSkuId, null)
  const house = houseIndex([], [{ id: 'p-board', darazSkuId: one.darazSkuId }])
  const out = matchOffers([item(9920000002, [sku(9920010003, 'TW-9900010009')])], house, { now: NOW, priceOf: same })
  assert.equal(out.offers[0].productId, 'p-board')
})

test('a copy with any SKU that names no house row is not copied at all, and is named', () => {
  const out = match([item(9920000004, [sku(9920010005, 'TW-9900010001'), sku(9920010006, 'TW-9900099999')])])
  assert.deepEqual(out.offers, [])
  assert.deepEqual(out.unmatched, [{ itemSku: 'DZ-9920000004', name: 'Item 9920000004', reason: 'no house product for TW-9900099999' }])
  assert.deepEqual([...out.skus], ['DZ-9920000004'], 'still set aside: never a product of the shop')
})

test('a copy whose SKUs name two house products is not copied', () => {
  const out = match([item(9920000005, [sku(9920010007, 'TW-9900010001'), sku(9920010008, 'TW-9900010009')])])
  assert.deepEqual(out.offers, [])
  assert.equal(out.unmatched[0].reason, 'its SKUs name more than one house product')
})

test('an ordinary item is neither an offer nor set aside', () => {
  const out = match([item(9920000006, [sku(9920010009, 'OWN-1')]), item(9920000007, [sku(9920010010, 'TW-9900010009'), sku(9920010011, 'OWN-2')])])
  assert.deepEqual([out.offers, out.unmatched, [...out.skus]], [[], [], []])
})

test('the offer is priced by the shop\'s rule from Daraz\'s own figures, which are kept beside it', () => {
  const raw = [item(9920000008, [sku(9920010012, 'TW-9900010009', { price: 1000, special_price: 800, special_to_time: '2099-01-01 00:00:00' })])]
  const out = match(raw, d => ({ price: d.price + 50, salePrice: d.salePrice == null ? null : d.salePrice + 50 }))
  assert.deepEqual(out.offers.map(o => [o.darazPrice, o.darazSalePrice, o.price, o.salePrice]), [[1000, 800, 1050, 850]])
  assert.deepEqual(skuFigures(raw[0].skus[0], NOW), { price: 1000, salePrice: 800 })
  assert.deepEqual(skuFigures(sku(1, 'TW-1', { special_price: 800, special_to_time: '2026-11-01 00:00:00' }), NOW), { price: 1000, salePrice: null }, 'an ended sale is no sale')
})

test('a copy whose price comes out at nothing is not copied', () => {
  const out = match([item(9920000009, [sku(9920010013, 'TW-9900010009')])], () => ({ price: 0, salePrice: null }))
  assert.deepEqual(out.offers, [])
  assert.equal(out.unmatched[0].reason, 'bad price')
})

test('an item Daraz lists twice in one answer gives its offers once', () => {
  const twice = item(9920000010, [sku(9920010014, 'TW-9900010009')])
  assert.equal(match([twice, twice]).offers.length, 1)
})

test('the stock-only run reads every SKU, at 0 when Daraz no longer sells it', () => {
  const raw = [item(1, [sku(11, 'TW-5', { quantity: 4 }), sku(12, 'TW-6', { Status: 'inactive', quantity: 9 })]), item(2, [sku(21, 'TW-7', { quantity: 3 })], { status: 'InActive' })]
  assert.deepEqual(offerStock(raw), { skuIds: ['11', '12', '21'], stock: [4, 0, 0] })
})
