// The rules that make one catalog job serve every shop: the price rule, a vendor shop's switches,
// the half-catalog guard, who owns a SKU, the content hash, and the composition itself (planShop),
// which for the house shop must reproduce the golden plans of house-characterization.test.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CONTROL_DEFAULTS, parseControls } from './controls.mjs'
import {
  HOUSE_SHOP_SLUG, PERCENT_MIN, PERCENT_MAX, SMALL_SHOP,
  parsePercent, applyPriceRule, shopControls, planOptions, catalogGuard, splitConflicts,
  contentHash, planContent, pickCatalogShops, mapShop, planShop, darazIds, orderReviewQueue,
  housePricing, darazFigures, vendorPricing, mapDaraz,
} from './catalog-rules.mjs'
import { applyMargin } from './margin.mjs'
import { darazRegularPrices } from './catalog-rules.mjs'
import { planSync } from './plan-sync.mjs'

const NOW = new Date('2026-12-01T00:00:00Z')
const read = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
const plain = value => JSON.parse(JSON.stringify(value))

const raw = read('catalog-raw.json').products
const existing = read('site-existing.json')
const golden = read('house-golden.json')

const HOUSE = { isHouse: true, catalogSync: true, pricePercent: 0 }
const VENDOR = { isHouse: false, catalogSync: true, pricePercent: 0 }
const MESSAGE = 'Enter a percentage between -50 and 100'

// A mapped product as map.mjs makes one, with only the fields the rules read.
const product = (over = {}) => ({
  sku: 'DZ-9900000501', name: 'Invented Kettle', description: 'Boils water.', brand: null, images: ['https://img.example.invalid/a.jpg'],
  price: 1000, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null, stock: 5, darazCategoryId: '990001',
  options: [], variants: [], ...over,
})

// ── The price rule ───────────────────────────────────────────────────────────

test('the constants are the ones the plan names', () => {
  assert.deepEqual([HOUSE_SHOP_SLUG, PERCENT_MIN, PERCENT_MAX, SMALL_SHOP], ['trendwave', -50, 100, 20])
})

test('a rule of 0 hands the product back untouched', () => {
  const m = product({ price: 99.5 })
  assert.equal(applyPriceRule(m, 0), m)
  assert.equal(m.price, 99.5, 'not rounded either')
})

test('plus ten percent on 1000 is 1100 and minus ten on 999 is 899', () => {
  assert.equal(applyPriceRule(product({ price: 1000 }), 10).price, 1100)
  assert.equal(applyPriceRule(product({ price: 999 }), -10).price, 899)
  const sale = applyPriceRule(product({ price: 1000, salePrice: 800, salePriceExpiresAt: '2026-12-19T18:15:00.000Z' }), 10)
  assert.deepEqual([sale.price, sale.salePrice, sale.salePriceExpiresAt], [1100, 880, '2026-12-19T18:15:00.000Z'])
})

test('a sale that rounding makes equal to the price is dropped with its dates', () => {
  const out = applyPriceRule(product({ price: 2, salePrice: 1.6, salePriceStartsAt: '2026-11-01T00:00:00.000Z', salePriceExpiresAt: '2026-12-19T18:15:00.000Z' }), 10)
  assert.deepEqual([out.price, out.salePrice, out.salePriceStartsAt, out.salePriceExpiresAt], [2, null, null, null])
})

test('a variant with no price of its own keeps none', () => {
  const m = product({ variants: [{ sku: 'DZ-9900050001', price: null, stock: 1 }, { sku: 'DZ-9900050002', price: 500, stock: 2 }] })
  assert.deepEqual(applyPriceRule(m, 10).variants.map(v => v.price), [null, 550])
})

test('the input object is not changed', () => {
  const m = product({ price: 1000, salePrice: 800, variants: [{ sku: 'DZ-9900050002', price: 500, stock: 2 }] })
  const before = plain(m)
  const out = applyPriceRule(m, -25)
  assert.deepEqual(plain(m), before)
  assert.notEqual(out, m)
  assert.notEqual(out.variants[0], m.variants[0])
  assert.deepEqual([out.price, out.salePrice, out.variants[0].price], [750, 600, 375])
  assert.deepEqual([out.sku, out.name, out.stock, out.variants[0].stock], [m.sku, m.name, 5, 2], 'everything but prices is carried over')
})

test('a price never falls below 1', () => {
  const out = applyPriceRule(product({ price: 1, variants: [{ sku: 'DZ-9900050003', price: 0.4, stock: 1 }] }), -50)
  assert.deepEqual([out.price, out.variants[0].price], [1, 1])
})

test('percentages outside -50 to 100, or not numbers, are refused with the message', () => {
  for (const bad of [-50.1, 100.1, -51, 101, 'abc', '', '  ', null, undefined, NaN, Infinity, true, {}, [], '5%']) {
    assert.deepEqual(parsePercent(bad), { error: MESSAGE }, `refuses ${JSON.stringify(bad)}`)
  }
  for (const [good, percent] of [[-50, -50], [100, 100], [0, 0], ['7.5', 7.5], [' -5 ', -5]]) {
    assert.deepEqual(parsePercent(good), { percent }, `accepts ${JSON.stringify(good)}`)
  }
})

test('12.345 is kept as 12.3', () => {
  assert.deepEqual(parsePercent(12.345), { percent: 12.3 })
  assert.deepEqual(parsePercent('-12.36'), { percent: -12.4 })
})

// ── Switches ─────────────────────────────────────────────────────────────────

test('the house shop gets the switches from Settings exactly', () => {
  const c = { ...CONTROL_DEFAULTS, websitePrices: false }
  assert.equal(shopControls(c, { isHouse: true }), c)
})

test('a vendor shop always follows Daraz and never alerts the owner', () => {
  const c = {
    ...CONTROL_DEFAULTS, websiteSync: false, websitePrices: false, websiteNewProducts: false, websiteHideRemoved: false,
    websiteVariants: false, websiteStock: false, homepageFlags: false, categoryArt: true, notifyChanges: true,
  }
  const before = plain(c)
  const on = shopControls(c, { isHouse: false, catalogSync: true })
  for (const key of ['websitePrices', 'websiteNewProducts', 'websiteHideRemoved', 'websiteVariants', 'websiteStock', 'homepageFlags']) {
    assert.equal(on[key], true, key)
  }
  assert.deepEqual([on.categoryArt, on.notifyChanges], [false, false])
  assert.equal(on.websiteSync, true)
  assert.equal(shopControls(c, { isHouse: false, catalogSync: false }).websiteSync, false)
  assert.equal(on.priceHoldPercent, c.priceHoldPercent, 'the rest is carried over')
  assert.deepEqual(plain(c), before, 'the settings object is not changed')
})

test('a vendor shop has no price hold and the house shop keeps the one from Settings', () => {
  assert.deepEqual(planOptions(CONTROL_DEFAULTS, VENDOR, { applyHeld: false }), { applyHeld: true, holdOver: Infinity })
  assert.deepEqual(planOptions(CONTROL_DEFAULTS, HOUSE, { applyHeld: false }), { applyHeld: false, holdOver: 0.2 })
  assert.deepEqual(planOptions({ ...CONTROL_DEFAULTS, priceHoldPercent: 35 }, HOUSE, { applyHeld: true }), { applyHeld: true, holdOver: 0.35 })

  // A 90% drop on Daraz: 1200 on the site, 120 on Daraz now.
  const item = raw.find(p => p.item_id === 9900000001)
  const cheap = { ...item, skus: item.skus.map(s => ({ ...s, price: 120, special_price: 0 })) }
  const site = [{ id: 'site-x', sku: 'DZ-9900000001', name: 'x', price: 1200, salePrice: null, salePriceExpiresAt: null, isActive: true, variants: [] }]
  const vendor = planShop([cheap], site, VENDOR, CONTROL_DEFAULTS, { now: NOW })
  assert.deepEqual(vendor.plan.priceChanges.map(c => [c.changePercent, c.held]), [[-90, false]])
  const house = planShop([cheap], site, HOUSE, CONTROL_DEFAULTS, { now: NOW })
  assert.deepEqual(house.plan.priceChanges.map(c => [c.changePercent, c.held]), [[-90, true]])
})

// ── The half-catalog guard ───────────────────────────────────────────────────

const refusal = (mapped, active) => `Daraz returned ${mapped} sellable products but the site has ${active}; refusing to sync`

test("for the house shop half a catalog is refused with today's message, more than half is not, an empty site is not, and --accept-shrink changes nothing", () => {
  assert.equal(catalogGuard(49, 100, { isHouse: true }), refusal(49, 100))
  assert.equal(catalogGuard(50, 100, { isHouse: true }), null, 'exactly half passes, as today')
  assert.equal(catalogGuard(51, 100, { isHouse: true }), null)
  assert.equal(catalogGuard(0, 0, { isHouse: true }), null)
  assert.equal(catalogGuard(49, 100, { isHouse: true, acceptShrink: true }), refusal(49, 100))
  assert.equal(catalogGuard(2, 6, { isHouse: true }), refusal(2, 6), 'the house shop has no small-shop exception')
})

test('a 6-product shop dropping to 2 is copied', () => {
  assert.equal(catalogGuard(2, 6, { isHouse: false }), null)
  assert.equal(catalogGuard(1, 19, { isHouse: false }), null)
  assert.equal(catalogGuard(9, 20, { isHouse: false }), refusal(9, 20), 'at 20 active products the guard is back')
})

test('a 600-product shop dropping to 200 is refused', () => {
  assert.equal(catalogGuard(200, 600, { isHouse: false }), refusal(200, 600))
  assert.equal(catalogGuard(300, 600, { isHouse: false }), null)
})

test('a 600-product shop dropping to 200 is copied with --accept-shrink', () => {
  assert.equal(catalogGuard(200, 600, { isHouse: false, acceptShrink: true }), null)
  assert.equal(catalogGuard(0, 600, { isHouse: false, acceptShrink: true }), null)
})

test('an empty Daraz answer is always refused without --accept-shrink, even for a small shop', () => {
  assert.equal(catalogGuard(0, 6, { isHouse: false }), refusal(0, 6))
  assert.equal(catalogGuard(0, 600, { isHouse: false }), refusal(0, 600))
})

test('a shop with nothing on the site yet is never refused', () => {
  assert.equal(catalogGuard(0, 0, { isHouse: false }), null)
  assert.equal(catalogGuard(500, 0, { isHouse: false }), null)
  assert.equal(catalogGuard(0, 0, { isHouse: true }), null)
})

// ── Who owns a SKU ───────────────────────────────────────────────────────────

const ME = { shopId: 'shop-new', vendorId: 'vendor-1', sellerId: '99123', houseShopId: 'shop-house' }
const owner = (over = {}) => ({
  productId: 'prod-old', shopId: 'shop-old', vendorId: 'vendor-1', shopStatus: 'ARCHIVED', connectionStatus: 'CONNECTED', sellerId: '99123', ...over,
})
const withVariants = product({
  sku: 'DZ-9900000502', name: 'Invented Jar',
  variants: [{ sku: 'DZ-9900050021', price: null, stock: 1 }, { sku: 'DZ-9900050022', price: null, stock: 1 }],
})

test('a product whose SKU another shop owns is skipped and named', () => {
  const m = product()
  const other = product({ sku: 'DZ-9900000503', name: 'Invented Free One' })
  const out = splitConflicts([m, other], new Map([[m.sku, owner({ vendorId: 'vendor-2', shopStatus: 'ACTIVE' })]]), ME)
  assert.deepEqual(out.own, [other])
  assert.deepEqual(out.move, [])
  assert.deepEqual(out.conflicts, [{ sku: m.sku, name: 'Invented Kettle', ownerShopId: 'shop-old' }])
})

test('a product whose variant SKU another shop owns is skipped', () => {
  const out = splitConflicts([withVariants], new Map([['DZ-9900050022', owner({ vendorId: 'vendor-2', shopStatus: 'ACTIVE' })]]), ME)
  assert.deepEqual(out.own, [])
  assert.deepEqual(out.conflicts, [{ sku: withVariants.sku, name: 'Invented Jar', ownerShopId: 'shop-old' }])
})

test("an unowned SKU and a SKU of the same shop are the shop's own", () => {
  const fresh = product({ sku: 'DZ-9900000504' })
  const owners = new Map([
    [withVariants.sku, owner({ shopId: 'shop-new', shopStatus: 'ACTIVE', productId: 'prod-mine' })],
    ['DZ-9900050021', owner({ shopId: 'shop-new', shopStatus: 'ACTIVE', productId: 'prod-mine' })],
  ])
  const out = splitConflicts([fresh, withVariants], owners, ME)
  assert.deepEqual(out, { own: [fresh, withVariants], move: [], conflicts: [] })
  assert.equal(out.own[1], withVariants, 'the mapped objects themselves, in mapped order')
})

test('a SKU owned by nobody (null) belongs to the house shop', () => {
  const m = product()
  const nobody = new Map([[m.sku, { productId: 'prod-legacy', shopId: null, vendorId: null, shopStatus: null, connectionStatus: null, sellerId: null }]])
  // For a vendor shop it is the house shop's: a conflict.
  assert.deepEqual(splitConflicts([m], nobody, ME).conflicts, [{ sku: m.sku, name: m.name, ownerShopId: 'shop-house' }])
  // For the house shop it is its own.
  const house = { shopId: 'shop-house', vendorId: 'vendor-platform', sellerId: '99001', houseShopId: 'shop-house' }
  assert.deepEqual(splitConflicts([m], nobody, house), { own: [m], move: [], conflicts: [] })
  // And on a database with no house shop row at all, the house run has no shop id either.
  const legacy = { shopId: null, vendorId: null, sellerId: null, houseShopId: null }
  assert.deepEqual(splitConflicts([m], nobody, legacy), { own: [m], move: [], conflicts: [] })
})

test("a product owned by the same vendor's archived shop on the same seller account is moved", () => {
  const owners = new Map([
    [withVariants.sku, owner()],
    ['DZ-9900050021', owner()],
  ])
  const out = splitConflicts([withVariants], owners, ME)
  assert.deepEqual(out.own, [])
  assert.deepEqual(out.conflicts, [])
  assert.deepEqual(out.move, [{ productId: 'prod-old', sku: withVariants.sku, name: 'Invented Jar', fromShopId: 'shop-old' }])
})

test('the same, when the old shop is not archived but its connection is DISCONNECTED, is moved', () => {
  const m = product()
  const out = splitConflicts([m], new Map([[m.sku, owner({ shopStatus: 'ACTIVE', connectionStatus: 'DISCONNECTED' })]]), ME)
  assert.deepEqual(out.move, [{ productId: 'prod-old', sku: m.sku, name: m.name, fromShopId: 'shop-old' }])
  // A shop that never had a connection row is not CONNECTED either.
  const never = splitConflicts([m], new Map([[m.sku, owner({ shopStatus: 'PAUSED', connectionStatus: null })]]), ME)
  assert.equal(never.move.length, 1)
})

test('an owner of another vendor is a conflict even with the same seller id', () => {
  const m = product()
  const out = splitConflicts([m], new Map([[m.sku, owner({ vendorId: 'vendor-2' })]]), ME)
  assert.deepEqual([out.move, out.conflicts], [[], [{ sku: m.sku, name: m.name, ownerShopId: 'shop-old' }]])
})

test('an owner of the same vendor that is still CONNECTED is a conflict', () => {
  const m = product()
  const out = splitConflicts([m], new Map([[m.sku, owner({ shopStatus: 'ACTIVE', connectionStatus: 'CONNECTED' })]]), ME)
  assert.deepEqual([out.move.length, out.conflicts.length], [0, 1])
  const paused = splitConflicts([m], new Map([[m.sku, owner({ shopStatus: 'PAUSED', connectionStatus: 'CONNECTED' })]]), ME)
  assert.deepEqual([paused.move.length, paused.conflicts.length], [0, 1])
})

test('an owner with a different or empty seller id is a conflict', () => {
  const m = product()
  for (const sellerId of ['99124', '', null, undefined]) {
    const out = splitConflicts([m], new Map([[m.sku, owner({ sellerId })]]), ME)
    assert.deepEqual([out.move.length, out.conflicts.length], [0, 1], `seller id ${JSON.stringify(sellerId)}`)
  }
  // Two empty seller ids are not "the same account".
  const blank = splitConflicts([m], new Map([[m.sku, owner({ sellerId: '' })]]), { ...ME, sellerId: '' })
  assert.deepEqual([blank.move.length, blank.conflicts.length], [0, 1])
  // Nor are two missing vendors "the same vendor".
  const noVendor = splitConflicts([m], new Map([[m.sku, owner({ vendorId: null })]]), { ...ME, vendorId: null })
  assert.deepEqual([noVendor.move.length, noVendor.conflicts.length], [0, 1])
})

test('a product whose SKUs are owned by two different shops is a conflict', () => {
  const owners = new Map([
    [withVariants.sku, owner()],
    ['DZ-9900050021', owner({ shopId: 'shop-older', productId: 'prod-older' })],
  ])
  const out = splitConflicts([withVariants], owners, ME)
  assert.deepEqual([out.own, out.move], [[], []])
  assert.deepEqual(out.conflicts, [{ sku: withVariants.sku, name: 'Invented Jar', ownerShopId: 'shop-old' }])
  // Partly this shop's and partly a movable shop's is not "every owned SKU belongs to one other shop".
  const mixed = new Map([
    [withVariants.sku, owner({ shopId: 'shop-new', productId: 'prod-mine', shopStatus: 'ACTIVE' })],
    ['DZ-9900050021', owner()],
  ])
  const half = splitConflicts([withVariants], mixed, ME)
  assert.deepEqual([half.own.length, half.move.length, half.conflicts.length], [0, 0, 1])
})

test('a product whose SKUs sit on two rows of the same old shop moves both rows', () => {
  const owners = new Map([
    [withVariants.sku, owner()],
    ['DZ-9900050022', owner({ productId: 'prod-old-2' })],
  ])
  const out = splitConflicts([withVariants], owners, ME)
  assert.deepEqual(out.move, [
    { productId: 'prod-old', sku: withVariants.sku, name: 'Invented Jar', fromShopId: 'shop-old' },
    { productId: 'prod-old-2', sku: withVariants.sku, name: 'Invented Jar', fromShopId: 'shop-old' },
  ])
})

test('nothing is ever moved into the house shop', () => {
  const m = product()
  const house = { shopId: 'shop-house', vendorId: 'vendor-1', sellerId: '99123', houseShopId: 'shop-house' }
  const out = splitConflicts([m], new Map([[m.sku, owner()]]), house)
  assert.deepEqual([out.own, out.move], [[], []])
  assert.deepEqual(out.conflicts, [{ sku: m.sku, name: m.name, ownerShopId: 'shop-old' }])
  // Nor out of it: the house shop's rows (and rows with no shop) stay where they are.
  const fromHouse = splitConflicts([m], new Map([[m.sku, owner({ shopId: 'shop-house' })]]), ME)
  assert.deepEqual([fromHouse.move.length, fromHouse.conflicts.length], [0, 1])
  const fromNobody = splitConflicts([m], new Map([[m.sku, owner({ shopId: null })]]), ME)
  assert.deepEqual([fromNobody.move.length, fromNobody.conflicts.length], [0, 1])
})

// ── Mapping per shop ─────────────────────────────────────────────────────────

test('a vendor shop\'s "Base : A" and "Base : B" stay two products', () => {
  const family = raw.filter(p => [9900000009, 9900000010, 9900000011].includes(p.item_id))
  const vendor = mapShop(family, VENDOR, NOW)
  assert.deepEqual(vendor.map(m => m.sku), ['DZ-9900000009', 'DZ-9900000010', 'DZ-9900000011'])
  assert.deepEqual(vendor.map(m => m.name), ['Silicone Phone Case : Red', 'Silicone Phone Case : Blue', 'Silicone Phone Case : Green'])
  assert.deepEqual(vendor.map(m => m.variants.length), [0, 0, 0])

  const house = mapShop(family, HOUSE, NOW)
  assert.deepEqual(house.map(m => [m.sku, m.name, m.variants.length]), [['DZ-9900000009', 'Silicone Phone Case', 3]])

  // The whole fixture: 21 sellable Daraz items for a vendor shop, 18 products for the house shop.
  assert.equal(mapShop(raw, VENDOR, NOW).length, 21)
  assert.equal(mapShop(raw, HOUSE, NOW).length, 18)
})

test('the house shop is always mapped at Daraz prices, whatever its row says', () => {
  assert.deepEqual(plain(mapShop(raw, { ...HOUSE, pricePercent: 25 }, NOW)), golden.mapped)
})

test('the variants of a merged family keep the item id each came from', () => {
  const mapped = mapShop(raw, HOUSE, NOW)
  const ids = darazIds(raw, mapped)
  const variant = sku => ids.variants.find(v => v.sku === sku)
  assert.deepEqual(
    ['DZ-9900010015', 'DZ-9900010016', 'DZ-9900010017'].map(sku => variant(sku)),
    [
      { sku: 'DZ-9900010015', itemId: '9900000009', skuId: '9900010015' },
      { sku: 'DZ-9900010016', itemId: '9900000010', skuId: '9900010016' },
      { sku: 'DZ-9900010017', itemId: '9900000011', skuId: '9900010017' },
    ])
  assert.deepEqual(ids.products.find(p => p.sku === 'DZ-9900000009'), { sku: 'DZ-9900000009', itemId: '9900000009', categoryId: '990002' })
  // One entry per mapped product, in mapped order; one per raw SKU, sellable or not.
  assert.deepEqual(ids.products.map(p => p.sku), mapped.map(m => m.sku))
  assert.equal(ids.variants.length, raw.reduce((n, p) => n + p.skus.length, 0))
  assert.deepEqual(variant('DZ-9900010009'), { sku: 'DZ-9900010009', itemId: '9900000006', skuId: '9900010009' })
})

// ── Content ──────────────────────────────────────────────────────────────────

test('content is refreshed only when the hash differs', () => {
  const a = product()
  const b = product({ sku: 'DZ-9900000505', name: 'Invented Pan' })
  const c = product({ sku: 'DZ-9900000506', name: 'Invented Lid' })
  const fresh = product({ sku: 'DZ-9900000507' })
  assert.match(contentHash(a), /^[0-9a-f]{64}$/)
  assert.equal(contentHash(a), contentHash({ ...a, price: 5, stock: 0, sku: 'DZ-1' }), 'only name, description, brand and pictures count')
  for (const change of [{ name: 'x' }, { description: 'x' }, { brand: 'x' }, { images: [] }]) {
    assert.notEqual(contentHash(a), contentHash({ ...a, ...change }), Object.keys(change)[0])
  }

  const site = [
    { id: 'p-a', sku: a.sku, contentHash: contentHash(a) },
    { id: 'p-b', sku: b.sku, contentHash: contentHash({ ...b, description: 'The old words.' }) },
    { id: 'p-c', sku: c.sku, contentHash: null },
  ]
  assert.deepEqual(planContent([a, b, c, fresh], site), [
    { id: 'p-b', name: 'Invented Pan', description: b.description, brand: null, images: b.images, contentHash: contentHash(b) },
    { id: 'p-c', name: 'Invented Lid', description: c.description, brand: null, images: c.images, contentHash: contentHash(c) },
  ])
})

// ── Which shops, which reviews ───────────────────────────────────────────────

test('the house shop is never in the vendor list, and a shop with catalog copying off is dropped', () => {
  const shops = [
    { slug: 'trendwave', catalogSync: true },
    { slug: 'seed-gadget-house', catalogSync: true },
    { slug: 'balapasa', catalogSync: false },
    { slug: 'seed-kitchen-corner', catalogSync: true },
  ]
  assert.deepEqual(pickCatalogShops(shops).map(s => s.slug), ['seed-gadget-house', 'seed-kitchen-corner'])
  assert.deepEqual(pickCatalogShops(shops, { only: 'seed-kitchen-corner' }).map(s => s.slug), ['seed-kitchen-corner'])
  assert.deepEqual(pickCatalogShops(shops, { only: 'trendwave' }), [])
  assert.deepEqual(pickCatalogShops(shops, { only: 'balapasa' }), [])
  assert.deepEqual(pickCatalogShops(shops, { only: 'no-such-shop' }), [])
})

test('a vendor product never checked comes before a house product checked yesterday', () => {
  const rows = [
    { id: 'house-1', reviewsCheckedAt: new Date('2026-11-30T06:00:00Z') },
    { id: 'vendor-1', reviewsCheckedAt: null },
  ]
  const before = [...rows]
  assert.deepEqual(orderReviewQueue(rows).map(r => r.id), ['vendor-1', 'house-1'])
  assert.deepEqual(rows, before, 'the input list is not reordered')
  assert.equal(orderReviewQueue(rows)[0], rows[1], 'the same rows')
})

test('among checked products the oldest check comes first, whoever owns it', () => {
  const rows = [
    { id: 'house-2', reviewsCheckedAt: new Date('2026-11-29T06:00:00Z') },
    { id: 'vendor-b', reviewsCheckedAt: '2026-11-20T06:00:00.000Z' },
    { id: 'house-1', reviewsCheckedAt: new Date('2026-11-25T06:00:00Z') },
    { id: 'vendor-a', reviewsCheckedAt: new Date('2026-11-25T06:00:00Z') },
    { id: 'vendor-z', reviewsCheckedAt: null },
    { id: 'house-9', reviewsCheckedAt: undefined },
  ]
  assert.deepEqual(orderReviewQueue(rows).map(r => r.id), ['house-9', 'vendor-z', 'vendor-b', 'house-1', 'vendor-a', 'house-2'])
})

// ── The composition ──────────────────────────────────────────────────────────

test('planShop for the house shop reproduces every golden plan', () => {
  const sets = {
    default: [{}, {}],
    applyHeld: [{}, { applyHeld: true }],
    pricesOff: [{ websitePrices: false }, {}],
    variantsAndNewOff: [{ websiteVariants: false, websiteNewProducts: false }, {}],
    hideRemovedOff: [{ websiteHideRemoved: false }, {}],
  }
  assert.deepEqual(Object.keys(sets), Object.keys(golden.plans), 'every golden plan is covered')
  for (const [name, [switches, opts]] of Object.entries(sets)) {
    const out = planShop(raw, existing, HOUSE, { ...CONTROL_DEFAULTS, ...switches }, { ...opts, now: NOW })
    assert.deepEqual(plain({ plan: out.plan, off: out.off }), golden.plans[name], name)
    assert.deepEqual(out.mapped.map(m => m.sku), golden.mappedSkus, `${name}: mapped SKUs`)
    assert.deepEqual(plain(out.mapped), golden.mapped, `${name}: mapped products`)
  }
})

test('a product set aside as a conflict is neither planned nor hidden', () => {
  const skip = new Set(['DZ-9900000023', 'DZ-9900000021'])
  const all = planShop(raw, existing, HOUSE, CONTROL_DEFAULTS, { now: NOW })
  const out = planShop(raw, existing, HOUSE, CONTROL_DEFAULTS, { now: NOW, skip })
  assert.equal(out.mapped.length, all.mapped.length - 2)
  assert.deepEqual(out.plan.create, [], 'the skipped new product is not created')
  assert.equal(out.plan.priceChanges.some(c => c.sku === 'DZ-9900000021'), false)
  assert.deepEqual(out.plan.deactivate, all.plan.deactivate, 'and the site row of a skipped SKU is not hidden as gone from Daraz')
  // Everything else is planned as without the skip.
  assert.deepEqual(out.plan.priceChanges, all.plan.priceChanges.filter(c => c.sku !== 'DZ-9900000021'))
  assert.deepEqual(out.plan.variantChanges, all.plan.variantChanges)
})

test('a vendor shop at minus five percent plans the same products at 95% of the price', () => {
  const flat = planShop(raw, [], VENDOR, CONTROL_DEFAULTS, { now: NOW })
  const less = planShop(raw, [], { ...VENDOR, pricePercent: -5 }, CONTROL_DEFAULTS, { now: NOW })
  assert.deepEqual(less.off, [])
  assert.equal(less.plan.create.length, 21)
  assert.deepEqual(less.plan.create.map(m => m.sku), flat.plan.create.map(m => m.sku))
  const at95 = x => (x == null ? null : Math.max(1, Math.round(x * 0.95)))
  for (const [i, m] of less.plan.create.entries()) {
    const base = flat.plan.create[i]
    assert.equal(m.price, at95(base.price), `${m.sku} price`)
    assert.equal(m.salePrice, at95(base.salePrice), `${m.sku} sale price`)
    assert.deepEqual(m.variants.map(v => v.price), base.variants.map(v => at95(v.price)), `${m.sku} variants`)
    assert.deepEqual([m.name, m.slug, m.stock, m.images], [base.name, base.slug, base.stock, base.images])
  }
  assert.equal(less.plan.create.find(m => m.sku === 'DZ-9900000001').price, 808, '850 at minus five percent')

  // With the switches from Settings all off, a vendor shop still follows Daraz.
  const off = { ...CONTROL_DEFAULTS, websitePrices: false, websiteNewProducts: false, websiteHideRemoved: false, websiteVariants: false }
  const still = planShop(raw, [], { ...VENDOR, pricePercent: -5 }, off, { now: NOW })
  assert.deepEqual([still.off, still.plan.create.length], [[], 21])
})

// ── The blacklist ────────────────────────────────────────────────────────────
// Fixtures are raw Daraz items run through mapShop and darazIds, never hand-made mapped objects.

import { blockedSkus, sellerSkusOfRaw, withoutBlocked, NOT_COPIED_BLOCKED, NOT_COPIED_LOOKALIKE } from './catalog-rules.mjs'
import * as blocksCopy from './blocks.mjs'
import * as website from '../../src/lib/catalog/blacklist.ts'

const block = (over = {}) => ({ id: 'block-1', sku: null, darazItemIds: [], sellerSkus: [], vendorId: 'vendor-1', ...over })
const itemsOf = ids => raw.filter(p => ids.includes(p.item_id))
// A raw item copied under a new item id and SkuId, as Daraz would answer for a relisted or copied listing.
const relisted = (from, itemId, skuId, sellerSku) => {
  const p = structuredClone(raw.find(x => x.item_id === from))
  p.item_id = itemId
  p.skus = [{ ...p.skus[0], SkuId: skuId, SellerSku: sellerSku }]
  return p
}
const matchOf = (items, shop, blocks, vendorId = 'vendor-1') => {
  const mapped = mapShop(items, shop, NOW)
  const itemOfSku = new Map(darazIds(items, mapped).variants.map(v => [v.sku, v.itemId]))
  return { mapped, ...blockedSkus(mapped, blocks, itemOfSku, sellerSkusOfRaw(items), vendorId) }
}

test('a blocked row still takes Daraz content and stays blocked', () => {
  const items = itemsOf([9900000001])
  const blocks = [block({ sku: 'DZ-9900000001', darazItemIds: ['9900000001'] })]
  const { mapped, blocked, lookalike } = matchOf(items, VENDOR, blocks)
  assert.deepEqual([...blocked], ['DZ-9900000001'])
  assert.deepEqual([...lookalike], [])
  // The site row has an old hash: the content refresh still plans Daraz's new name for it.
  const site = [{ ...existing.find(e => e.sku === 'DZ-9900000001'), name: 'An old name', contentHash: 'old' }]
  assert.deepEqual(planContent(mapped, site).map(c => [c.id, c.name]), [['site-p01', mapped[0].name]])
  // And it is planned like any other row: never created again, never set aside.
  const out = planShop(items, site, VENDOR, CONTROL_DEFAULTS, { now: NOW })
  assert.deepEqual(out.plan.create, [])
  const kept = withoutBlocked(out.plan.create, { blocked, lookalike })
  assert.deepEqual([kept.create, kept.lines], [[], []])
})

test('a merged family is caught when any of its Daraz items is blocked', () => {
  const items = itemsOf([9900000009, 9900000010, 9900000011])
  const { mapped, blocked } = matchOf(items, HOUSE, [block({ sku: 'DZ-9900000099', darazItemIds: ['9900000010'] })])
  assert.deepEqual(mapped.map(m => m.sku), ['DZ-9900000009'], 'the three items are one house product')
  assert.deepEqual([...blocked], ['DZ-9900000009'])
  // A variant's own sku is caught too.
  assert.deepEqual([...matchOf(items, HOUSE, [block({ sku: 'DZ-9900010017' })]).blocked], ['DZ-9900000009'])
  // And a block of an unrelated item catches nothing.
  assert.deepEqual([...matchOf(items, HOUSE, [block({ sku: 'DZ-9900000001', darazItemIds: ['9900000001'] })]).blocked], [])
})

test('a product re-created under its old sku is not created', () => {
  const items = itemsOf([9900000001, 9900000002])
  const { blocked, lookalike } = matchOf(items, VENDOR, [block({ sku: 'DZ-9900000002', darazItemIds: ['9900000002'] })])
  // The row was deleted while blocked: the plan would create it again.
  const out = planShop(items, [], VENDOR, CONTROL_DEFAULTS, { now: NOW })
  assert.deepEqual(out.plan.create.map(m => m.sku), ['DZ-9900000001', 'DZ-9900000002'])
  const kept = withoutBlocked(out.plan.create, { blocked, lookalike })
  assert.deepEqual(kept.create.map(m => m.sku), ['DZ-9900000001'])
  assert.deepEqual(kept.lines, [`  NOT COPIED  ${out.plan.create[1].name.slice(0, 70)}: blocked by Bala Pasa`])
})

test('a relisted item with the same SellerSku is reported as a lookalike', () => {
  const items = [relisted(9900000001, 9900000777, 9900077701, 'Seller-Sku-1')]
  const blocks = [block({ sku: 'DZ-9900000001', darazItemIds: ['9900000001'], sellerSkus: ['seller-sku-1'] })]
  const same = matchOf(items, VENDOR, blocks, 'vendor-1')
  assert.deepEqual([[...same.blocked], [...same.lookalike]], [[], ['DZ-9900000777']])
  const kept = withoutBlocked(same.mapped, same)
  assert.deepEqual(kept.create, [])
  assert.deepEqual(kept.lines, [`  NOT COPIED  ${same.mapped[0].name.slice(0, 70)}: looks like a blocked item`])
  // Another vendor's listing with the same SellerSku is its own.
  const other = matchOf(items, VENDOR, blocks, 'vendor-2')
  assert.deepEqual([[...other.blocked], [...other.lookalike]], [[], []])
  // Two unknown vendors are never the same vendor.
  const unknown = matchOf(items, VENDOR, [{ ...blocks[0], vendorId: null }], null)
  assert.deepEqual([...unknown.lookalike], [])
})

test('a mirror copy synced back is caught', () => {
  const items = [relisted(9900000001, 9900000888, 9900088801, 'TW-555')]
  const { blocked, fills } = matchOf(items, VENDOR, [block({ sku: 'DZ-555' })])
  assert.deepEqual([...blocked], ['DZ-9900000888'])
  assert.deepEqual(fills, [], "the copy's own SellerSku never fills the block")
  // A SellerSku that only looks similar is not a copy.
  assert.deepEqual([...matchOf([relisted(9900000001, 9900000888, 9900088801, 'TW-5556')], VENDOR, [block({ sku: 'DZ-555' })]).blocked], [])
})

test('a mirror copy already on the site is written onto its block, so the reconcile hides it', async () => {
  const items = [relisted(9900000001, 9900000888, 9900088801, 'TW-555')]
  const blocks = [block({ sku: 'DZ-555', darazItemIds: ['555'] })]
  const { blocked, mirrors } = matchOf(items, VENDOR, blocks)
  assert.deepEqual([...blocked], ['DZ-9900000888'])
  // The copy's row is on the site: nothing is created, so skipping creation alone would leave it listed.
  const site = [{ ...existing.find(e => e.sku === 'DZ-9900000001'), id: 'site-mirror', sku: 'DZ-9900000888' }]
  assert.deepEqual(planShop(items, site, VENDOR, CONTROL_DEFAULTS, { now: NOW }).plan.create, [])
  // Its item id goes onto the block, which the reconcile matches on (p.daraz_item_id = ANY(b.daraz_item_ids)).
  assert.deepEqual(mirrors, [{ blockId: 'block-1', itemIds: ['9900000888'] }])
  assert.match(blocksCopy.RECONCILE_BLOCKED_SQL[0], /p\.daraz_item_id = ANY\(b\.daraz_item_ids\)/)
  const calls = []
  await blocksCopy.addMirrorItemIds({ query: async (sql, params) => { calls.push([sql, params]) } }, mirrors)
  assert.deepEqual(calls.map(c => c[1]), [['block-1', ['9900000888']]])
  assert.match(calls[0][0], /^UPDATE product_blocks SET daraz_item_ids = ARRAY\(SELECT DISTINCT unnest\(daraz_item_ids \|\| \$2::text\[\]\)\)/)
  assert.match(calls[0][0], /WHERE id = \$1 AND lifted_at IS NULL$/)
  // A direct match needs no mirror write.
  assert.deepEqual(matchOf(itemsOf([9900000001]), VENDOR, [block({ sku: 'DZ-9900000001' })]).mirrors, [])
})

test('a relist before the block has seller skus is caught by its name or its content', () => {
  // Listed again under a new item id before any catalog run saw the old one: the block's seller skus are empty.
  const items = [relisted(9900000001, 9900000777, 9900077701, 'Seller-Sku-1')]
  const m = mapShop(items, VENDOR, NOW)[0]
  const base = { sku: 'DZ-9900000001', darazItemIds: ['9900000001'] }
  const byName = matchOf(items, VENDOR, [block({ ...base, productName: `  ${m.name.toUpperCase()} ` })])
  assert.deepEqual([[...byName.blocked], [...byName.lookalike]], [[], ['DZ-9900000777']])
  const byContent = matchOf(items, VENDOR, [block({ ...base, productName: 'Another name', contentHash: contentHash(m) })])
  assert.deepEqual([...byContent.lookalike], ['DZ-9900000777'])
  assert.deepEqual(withoutBlocked(byContent.mapped, byContent).lines, [`  NOT COPIED  ${m.name.slice(0, 70)}: looks like a blocked item`])
  // Another vendor's listing of the same name is its own.
  assert.deepEqual([...matchOf(items, VENDOR, [block({ ...base, productName: m.name })], 'vendor-2').lookalike], [])
  // Once the block knows its seller skus, they decide, as before.
  assert.deepEqual([...matchOf(items, VENDOR, [block({ ...base, productName: m.name, sellerSkus: ['other'] })]).lookalike], [])
  // A different product of the same vendor is created.
  assert.deepEqual([...matchOf(items, VENDOR, [block({ ...base, productName: 'Another name', contentHash: 'other' })]).lookalike], [])
})

test('a block without seller skus is filled from the raw answer', () => {
  const single = matchOf(itemsOf([9900000001]), VENDOR, [block({ sku: 'DZ-9900000001' })])
  assert.deepEqual(single.fills, [{ blockId: 'block-1', sellerSkus: ['seller-sku-1'] }])
  // A merged family fills with the SellerSku of every item behind it, once per block.
  const family = matchOf(itemsOf([9900000009, 9900000010, 9900000011]), HOUSE, [block({ id: 'block-2', darazItemIds: ['9900000011'] })])
  assert.deepEqual(family.fills, [{ blockId: 'block-2', sellerSkus: ['seller-sku-15', 'seller-sku-16', 'seller-sku-17'] }])
  // A block that already has seller skus is left alone.
  assert.deepEqual(matchOf(itemsOf([9900000001]), VENDOR, [block({ sku: 'DZ-9900000001', sellerSkus: ['x'] })]).fills, [])
  // The values come case-folded from the raw item.
  assert.deepEqual(sellerSkusOfRaw([relisted(9900000001, 9900000777, 9900077701, ' Mixed-Case ')])(mapShop([relisted(9900000001, 9900000777, 9900077701, ' Mixed-Case ')], VENDOR, NOW)[0]), ['mixed-case'])
})

test('rows are never moved out of a banned shop', () => {
  const owners = new Map([[product().sku, owner({ shopBanned: true })]])
  const out = splitConflicts([product()], owners, ME)
  assert.deepEqual(out.move, [])
  assert.deepEqual(out.conflicts, [{ sku: product().sku, name: 'Invented Kettle', ownerShopId: 'shop-old' }])
  // Without the ban the same owner is moved, as today.
  assert.equal(splitConflicts([product()], new Map([[product().sku, owner({ shopBanned: false })]]), ME).move.length, 1)
})

test('the reconcile statements agree with the website copy', () => {
  assert.deepEqual([...blocksCopy.RECONCILE_BLOCKED_SQL], [...website.RECONCILE_BLOCKED_SQL])
  assert.equal(blocksCopy.APPLY_BLOCKS_SQL, website.APPLY_BLOCKS_SQL)
  assert.match(blocksCopy.APPLY_BLOCKS_SQL, /AND p\.id = ANY\(\$1::text\[\]\)$/)
})

test('the not-copied wording agrees with the website copy', () => {
  assert.deepEqual([NOT_COPIED_BLOCKED, NOT_COPIED_LOOKALIKE], [website.NOT_COPIED_BLOCKED, website.NOT_COPIED_LOOKALIKE])
})

// ── The house shop's margin over Daraz ───────────────────────────────────────

// Item 1 of the fixture at Daraz 1000, on the site at 1000.
const kettleRaw = () => {
  const item = plain(raw.find(p => p.item_id === 9900000001))
  item.skus[0].price = 1000
  return [item]
}
const kettleRow = { id: 'site-p01', sku: 'DZ-9900000001', name: 'Steel Water Bottle 750ml', price: 1000, salePrice: null, salePriceExpiresAt: null, isActive: true, variants: [] }

test('planShop with no reprice plans exactly as before; with +10% a product at Daraz 1000 plans 1100', () => {
  const today = planShop(kettleRaw(), [kettleRow], HOUSE, CONTROL_DEFAULTS, { now: NOW })
  assert.deepEqual(today.plan.priceChanges, [])
  assert.deepEqual(planShop(kettleRaw(), [kettleRow], HOUSE, CONTROL_DEFAULTS, { now: NOW, reprice: undefined, noHold: undefined }), today)

  const seen = []
  const reprice = (m, row) => { seen.push([m.sku, row?.id]); return applyMargin(m, { mode: 'PERCENT', value: 10, own: false }) }
  const out = planShop(kettleRaw(), [kettleRow], HOUSE, CONTROL_DEFAULTS, { now: NOW, reprice })
  assert.deepEqual(seen, [['DZ-9900000001', 'site-p01']], 'reprice gets each mapped product and its site row')
  assert.equal(out.mapped[0].price, 1100)
  assert.deepEqual(out.plan.priceChanges.map(c => [c.new.price, c.held, c.changePercent]), [[1100, false, 10]])
  // A new product (no site row) is repriced too, and reprice is told there is no row.
  seen.length = 0
  assert.equal(planShop(kettleRaw(), [], HOUSE, CONTROL_DEFAULTS, { now: NOW, reprice }).plan.create[0].price, 1100)
  assert.deepEqual(seen, [['DZ-9900000001', undefined]])
})

test('planShop passes noHold to the plan: a 50% rule move is held without it and applied with it', () => {
  const reprice = m => applyMargin(m, { mode: 'PERCENT', value: 50, own: false })
  assert.equal(planShop(kettleRaw(), [kettleRow], HOUSE, CONTROL_DEFAULTS, { now: NOW, reprice }).plan.priceChanges[0].held, true)
  const free = planShop(kettleRaw(), [kettleRow], HOUSE, CONTROL_DEFAULTS, { now: NOW, reprice, noHold: new Set(['DZ-9900000001']) })
  assert.deepEqual(free.plan.priceChanges.map(c => [c.new.price, c.held]), [[1500, false]])
})

// Mapped products as map.mjs makes them, and the stored rows housePricing reads.
const dz = (over = {}) => product({ sku: 'DZ-9900000701', price: 1000, salePrice: 800, ...over })
const dzVariants = () => [{ sku: 'DZ-71', title: 'Red', price: 800, stock: 1 }, { sku: 'DZ-72', title: 'Blue', price: 950, stock: 1 }]
const stored = (over = {}) => ({
  sku: 'DZ-9900000701', priceRule: null, priceRuleValue: null, darazPrice: 1000, darazSalePrice: 800,
  price: 1000, salePrice: 800, salePriceStartsAt: null, salePriceExpiresAt: null, ...over,
})
const NONE = { mode: 'NONE', value: 0 }

test('housePricing with no default and no rules changes nothing and holds as today', () => {
  const all = [dz(), dz({ sku: 'DZ-9900000702' })]
  const hp = housePricing(all, { products: [stored(), stored({ sku: 'DZ-9900000702' })], variants: [] }, NONE)
  for (const m of all) assert.equal(hp.reprice(m), m)
  assert.deepEqual([...hp.noHold], [], 'stored figures equal to Daraz release nothing while no rule is in play')
  assert.equal(hp.summary, null)
})

test('housePricing: the default applies to products with no rule; own rules replace it', () => {
  const rows = [
    stored(),
    stored({ sku: 'DZ-9900000702', priceRule: 'AMOUNT', priceRuleValue: 50 }),
    stored({ sku: 'DZ-9900000703', priceRule: 'SAME', priceRuleValue: 0 }),
  ]
  const hp = housePricing([], { products: rows, variants: [] }, { mode: 'PERCENT', value: 10 })
  assert.deepEqual([hp.reprice(dz()).price, hp.reprice(dz()).salePrice], [1100, 880])
  assert.deepEqual([hp.reprice(dz({ sku: 'DZ-9900000702' })).price, hp.reprice(dz({ sku: 'DZ-9900000702' })).salePrice], [1050, 850])
  const same = dz({ sku: 'DZ-9900000703' })
  assert.equal(hp.reprice(same), same)
  // A product with no row yet (new on Daraz) follows the default.
  assert.equal(hp.reprice(dz({ sku: 'DZ-9900000799' })).price, 1100)
  assert.equal(hp.summary, 'margin: default +10% | 2 with own rule | 0 manual')
})

test('housePricing: MANUAL keeps the site\'s prices, sale dates and variant prices; a new variant never takes Daraz\'s', () => {
  const starts = new Date('2026-11-01T00:00:00Z'), ends = new Date('2026-12-30T00:00:00Z')
  const rows = [stored({ priceRule: 'MANUAL', price: 1500, salePrice: 1299, salePriceStartsAt: starts, salePriceExpiresAt: ends })]
  const variants = [{ sku: 'DZ-71', productSku: 'DZ-9900000701', price: 1299, darazPrice: 800 }]
  const hp = housePricing([], { products: rows, variants }, { mode: 'PERCENT', value: 10 })
  const out = hp.reprice(dz({ variants: [...dzVariants(), { sku: 'DZ-73', price: 990, stock: 1 }] }))
  assert.deepEqual([out.price, out.salePrice, out.salePriceStartsAt, out.salePriceExpiresAt], [1500, 1299, starts, ends])
  // DZ-72 and DZ-73 have no row of this product: the highest of the options' own prices, not Daraz's 950 and 990.
  assert.deepEqual(out.variants.map(v => [v.sku, v.price]), [['DZ-71', 1299], ['DZ-72', 1299], ['DZ-73', 1299]])
  assert.equal(hp.summary, 'margin: default +10% | 0 with own rule | 1 manual')
})

test('housePricing: noHold names ruled products whose stored Daraz figures equal this run\'s', () => {
  const variants = [{ sku: 'DZ-71', productSku: 'DZ-9900000701', price: null, darazPrice: 800 }, { sku: 'DZ-72', productSku: 'DZ-9900000701', price: null, darazPrice: 950 }]
  const all = [dz({ variants: dzVariants() })]
  const of = (rows, vs = variants, d = { mode: 'PERCENT', value: 10 }) => [...housePricing(all, { products: rows, variants: vs }, d).noHold]
  assert.deepEqual(of([stored()]), ['DZ-9900000701'])
  // Own rule, even SAME, with no default.
  assert.deepEqual(of([stored({ priceRule: 'SAME' })], variants, NONE), ['DZ-9900000701'])
  // Not stored yet, or Daraz moved since: held as today.
  assert.deepEqual(of([stored({ darazPrice: null, darazSalePrice: null })]), [])
  assert.deepEqual(of([stored({ darazPrice: 1100 })]), [])
  assert.deepEqual(of([stored({ darazSalePrice: null })]), [])
  assert.deepEqual(of([stored()], [{ ...variants[0] }, { ...variants[1], darazPrice: 900 }]), [])
  // A variant with no stored figure (new since the last run) does not stop it.
  assert.deepEqual(of([stored()], [variants[0], { ...variants[1], darazPrice: null }]), ['DZ-9900000701'])
  assert.deepEqual(of([stored()], [variants[0]]), ['DZ-9900000701'])
  // No row at all: a new product, nothing to release.
  assert.deepEqual(of([]), [])
})

test('housePricing: a variant\'s Daraz price is its own or the product\'s visible price', () => {
  const all = [dz({ variants: dzVariants().map(v => ({ ...v, price: null })) })]
  const variants = [{ sku: 'DZ-71', productSku: 'DZ-9900000701', price: null, darazPrice: 800 }, { sku: 'DZ-72', productSku: 'DZ-9900000701', price: null, darazPrice: 800 }]
  assert.deepEqual([...housePricing(all, { products: [stored()], variants }, { mode: 'PERCENT', value: 10 }).noHold], ['DZ-9900000701'])
})

test('darazFigures: this run\'s Daraz prices for the planned products, except a product whose move is held', () => {
  const all = [
    dz({ variants: dzVariants() }),
    dz({ sku: 'DZ-9900000702', price: 500, salePrice: null, variants: [{ sku: 'DZ-81', price: null }] }),
    dz({ sku: 'DZ-9900000703', price: 700, salePrice: null }),
    dz({ sku: 'DZ-9900000704', price: 900, salePrice: null }),
  ]
  const planned = all.slice(0, 3).map(m => ({ ...m, price: m.price * 2 })) // repriced: never what is stored
  const plan = {
    priceChanges: [{ sku: 'DZ-9900000702', held: true }, { sku: 'DZ-9900000703', held: true }],
    variantChanges: [],
  }
  // 702 has figures stored; 703 has none and the website (1000 / 800) is not at Daraz's 700: neither is stored.
  const rows = [stored({ sku: 'DZ-9900000702', darazPrice: 450 }), stored({ sku: 'DZ-9900000703', darazPrice: null })]
  const out = darazFigures(all, planned, plan, { products: rows, variants: [] })
  assert.deepEqual(out.products, [{ sku: 'DZ-9900000701', price: 1000, salePrice: 800 }])
  assert.deepEqual(out.variants, [{ sku: 'DZ-71', price: 800, regularPrice: null }, { sku: 'DZ-72', price: 950, regularPrice: null }])
  // With the raw answer's regular prices: stored beside the price the shopper pays.
  const regular = darazRegularPrices([{ item_id: 9900000701, skus: [{ SkuId: 71, price: '1000.00', special_price: 800 }, { SkuId: 72, price: 1200 }, { SkuId: '', price: 5 }, { SkuId: 73, price: 0 }] }])
  assert.deepEqual([...regular], [['DZ-71', 1000], ['DZ-72', 1200]])
  assert.deepEqual(darazFigures(all, planned, plan, { products: rows, variants: [] }, { regular }).variants,
    [{ sku: 'DZ-71', price: 800, regularPrice: 1000 }, { sku: 'DZ-72', price: 950, regularPrice: 1200 }])
  // A held variant move counts as held for its product.
  const vplan = { priceChanges: [], variantChanges: [{ productSku: 'DZ-9900000701', priceUpdates: [{ sku: 'DZ-72', held: true }] }] }
  const vout = darazFigures(all, planned, vplan, { products: [stored()], variants: [] })
  assert.equal(vout.products.some(p => p.sku === 'DZ-9900000701'), false)
  assert.equal(vout.variants.some(v => v.sku === 'DZ-71'), false)
  assert.deepEqual(vout.variants, [{ sku: 'DZ-81', price: 500, regularPrice: null }])
})

// The whole first-run story, through planShop as the job runs it: site rows, then two runs.
const siteRow = (over = {}) => ({ id: 'p1', sku: 'DZ-9900000701', name: 'Invented Kettle', price: 1000, salePrice: null, salePriceExpiresAt: null, isActive: true, contentHash: null, variants: [], ...over })
const rawItem = price => [{ item_id: 9900000701, status: 'Active', attributes: { name: 'Invented Kettle' }, images: ['https://img.example.invalid/a.jpg'], primary_category: 990001, skus: [{ SkuId: 71, Status: 'active', price, special_price: 0, quantity: 5 }] }]
const houseRun = (price, site, row, shopDefault, controls = parseControls(null)) => {
  const all = mapShop(rawItem(price), HOUSE, NOW)
  const pricing = { products: [row], variants: [] }
  const margin = housePricing(all, pricing, shopDefault)
  const { mapped, plan, full } = planShop(rawItem(price), [site], HOUSE, controls, { now: NOW, reprice: margin.reprice, noHold: margin.noHold })
  const figures = darazFigures(all, mapped, full, pricing, { pricesApplied: controls.websitePrices })
  return { plan, figures, noHold: margin.noHold }
}

test('a Daraz move held on the first run after deploy stores nothing, so the next run holds it again', () => {
  const PLUS5 = { mode: 'PERCENT', value: 5 }
  const row = stored({ price: 1000, salePrice: null, darazPrice: null, darazSalePrice: null })
  const one = houseRun(1500, siteRow(), row, NONE)
  assert.equal(one.plan.priceChanges[0].held, true)
  assert.deepEqual(one.figures.products, [])
  // Run 2 under a +5% default: still nothing stored, so not a rule move, and held again.
  const two = houseRun(1500, siteRow(), row, PLUS5)
  assert.equal(two.noHold.size, 0)
  assert.deepEqual([two.plan.priceChanges[0].new.price, two.plan.priceChanges[0].held], [1575, true])
  assert.deepEqual(two.figures.products, [])
})

test('a rule saved before the first run is held once, stored, and released by the next run', () => {
  const PLUS25 = { mode: 'PERCENT', value: 25 }
  const row = stored({ price: 1000, salePrice: null, darazPrice: null, darazSalePrice: null })
  // The website is at Daraz's own 1000: the +25% is the rule's alone.
  const one = houseRun(1000, siteRow(), row, PLUS25)
  assert.equal(one.plan.priceChanges[0].held, true)
  assert.deepEqual(one.figures.products, [{ sku: 'DZ-9900000701', price: 1000, salePrice: null }])
  const two = houseRun(1000, siteRow(), { ...row, darazPrice: 1000 }, PLUS25)
  assert.deepEqual([two.plan.priceChanges[0].new.price, two.plan.priceChanges[0].held], [1250, false])
})

test('a move that arrives while website prices are switched off stores nothing, and is held when they come back', () => {
  const PLUS5 = { mode: 'PERCENT', value: 5 }
  const off = { ...parseControls(null), websitePrices: false }
  const row = stored({ price: 1050, salePrice: null, darazPrice: 1000, darazSalePrice: null })
  const site = siteRow({ price: 1050 })
  const one = houseRun(1500, site, row, PLUS5, off)
  assert.deepEqual(one.plan.priceChanges, [])
  assert.deepEqual(one.figures.products, [])
  // Switched back on: the stored 1000 is not Daraz's 1500, so the +50% is Daraz's move and is held.
  const two = houseRun(1500, site, row, PLUS5)
  assert.equal(two.noHold.size, 0)
  assert.equal(two.plan.priceChanges[0].held, true)
  // A product with no move at all still has its figures stored while the switch is off.
  assert.deepEqual(houseRun(1000, site, row, PLUS5, off).figures.products, [{ sku: 'DZ-9900000701', price: 1000, salePrice: null }])
})

// ── A seller shop's rule ─────────────────────────────────────────────────────

const vendorRaw = read('vendor-catalog.json').products
const NO_ROWS = { products: [], variants: [] }
const shopOf = (over = {}) => ({ ...VENDOR, priceRule: null, priceAmount: null, ...over })

test('mapDaraz is the catalog at Daraz\'s own prices; mapShop is the same with the old percent on top', () => {
  const daraz = mapDaraz(vendorRaw, VENDOR, NOW)
  assert.deepEqual(mapShop(vendorRaw, VENDOR, NOW), daraz)
  assert.deepEqual(mapShop(vendorRaw, { ...VENDOR, pricePercent: -5 }, NOW), daraz.map(m => applyPriceRule(m, -5)))
  assert.deepEqual(mapDaraz(raw, HOUSE, NOW), mapShop(raw, HOUSE, NOW))
})

test('a shop that was never given a rule plans exactly what it planned before, for every percent', () => {
  for (const pricePercent of [-50, -12.5, -5, 0, 7.3, 100]) {
    const shop = shopOf({ pricePercent })
    const all = mapDaraz(vendorRaw, shop, NOW)
    const pricing = vendorPricing(all, NO_ROWS, shop)
    assert.equal(pricing.summary, null)
    const before = planShop(vendorRaw, [], shop, CONTROL_DEFAULTS, { now: NOW })
    const after = planShop(vendorRaw, [], shop, CONTROL_DEFAULTS, { now: NOW, reprice: pricing.reprice, noHold: pricing.noHold })
    assert.deepEqual(after.mapped, before.mapped, `percent ${pricePercent}`)
    assert.deepEqual(after.plan, before.plan, `percent ${pricePercent}`)
  }
})

test('vendorPricing: the shop\'s rule for products with none of their own, by the same arithmetic as the house margin', () => {
  const m = dz({ variants: dzVariants() })
  const priced = shop => vendorPricing([m], NO_ROWS, shopOf(shop)).reprice(m)
  assert.deepEqual(priced({ priceRule: 'PERCENT', pricePercent: -8 }), applyMargin(m, { mode: 'PERCENT', value: -8 }))
  assert.deepEqual(priced({ priceRule: 'AMOUNT', priceAmount: -50 }), applyMargin(m, { mode: 'AMOUNT', value: -50 }))
  assert.equal(priced({ priceRule: 'AMOUNT', priceAmount: -50 }).price, 950)
  assert.equal(priced({ priceRule: 'AMOUNT', priceAmount: -50 }).salePrice, 750)
  // Same as Daraz: the mapped product itself, whatever the percent column still holds.
  assert.equal(priced({ priceRule: 'SAME', pricePercent: -5 }), m)
  // Never below Rs 1, and a sale that is no longer below the price is dropped.
  const cheap = dz({ price: 40, salePrice: 30 })
  const floor = vendorPricing([cheap], NO_ROWS, shopOf({ priceRule: 'AMOUNT', priceAmount: -100 })).reprice(cheap)
  assert.deepEqual([floor.price, floor.salePrice], [1, null])
})

test('vendorPricing: a product\'s own rule replaces the shop\'s; a price the seller set keeps the site\'s figures', () => {
  const m = dz()
  const shop = shopOf({ priceRule: 'PERCENT', pricePercent: -8 })
  const run = row => vendorPricing([m], { products: [stored(row)], variants: [] }, shop)
  assert.equal(run({ priceRule: 'AMOUNT', priceRuleValue: -100 }).reprice(m).price, 900)
  assert.equal(run({ priceRule: 'SAME' }).reprice(m), m)
  assert.equal(run({ priceRule: 'PERCENT', priceRuleValue: 10 }).reprice(m).price, 1100)
  const manual = run({ priceRule: 'MANUAL', price: 777, salePrice: null })
  assert.deepEqual([manual.reprice(m).price, manual.reprice(m).salePrice], [777, null])
  assert.equal(manual.summary, 'price rule: 8% below Daraz | 0 with own rule | 1 set by the seller')
  // On a shop still on its old percent too, and then the run says so.
  const old = vendorPricing([m], { products: [stored({ priceRule: 'AMOUNT', priceRuleValue: -100 })], variants: [] }, shopOf({ pricePercent: -5 }))
  assert.equal(old.reprice(m).price, 900)
  assert.equal(old.summary, 'price rule: 5% below Daraz | 1 with own rule | 0 set by the seller')
  const other = dz({ sku: 'DZ-9900000702' })
  assert.deepEqual(old.reprice(other), applyPriceRule(other, -5))
})

test('vendorPricing: a move that comes only from a rule is named in noHold; a move Daraz made is not', () => {
  const m = dz()
  const shop = shopOf({ priceRule: 'PERCENT', pricePercent: -8 })
  assert.deepEqual([...vendorPricing([m], { products: [stored()], variants: [] }, shop).noHold], ['DZ-9900000701'])
  assert.equal(vendorPricing([m], { products: [stored({ darazPrice: 900 })], variants: [] }, shop).noHold.size, 0)
  assert.equal(vendorPricing([m], { products: [stored({ darazPrice: null })], variants: [] }, shop).noHold.size, 0)
  // Same as Daraz and no product rule: nothing moves by rule.
  assert.equal(vendorPricing([m], { products: [stored()], variants: [] }, shopOf({ priceRule: 'SAME' })).noHold.size, 0)
})

test('a vendor shop still holds nothing for size under a rule', () => {
  const item = plain(vendorRaw[0])
  const sku = `DZ-${item.item_id}`
  const row = { id: 'site-1', sku, name: 'Old name', price: 10, salePrice: null, salePriceExpiresAt: null, isActive: true, variants: [] }
  const shop = shopOf({ priceRule: 'AMOUNT', priceAmount: -50 })
  const all = mapDaraz([item], shop, NOW)
  const pricing = vendorPricing(all, NO_ROWS, shop)
  const moves = planShop([item], [row], shop, CONTROL_DEFAULTS, { now: NOW, reprice: pricing.reprice, noHold: pricing.noHold }).plan.priceChanges
  assert.equal(moves.length, 1)
  assert.equal(moves[0].held, false, 'a large move is the seller\'s own decision')
  assert.equal(moves[0].new.price, all[0].price - 50)
})

test('saving the percent a shop already had moves no price: the old percent and the PERCENT rule price alike', () => {
  for (const percent of [-50, -33.3, -12.5, -8, -5, -0.5, 2.5, 7.3, 10, 100]) {
    for (let price = 1; price <= 3000; price += 7) {
      for (const sale of [null, Math.round(price * 0.8), price - 1]) {
        const m = dz({ price, salePrice: sale && sale < price ? sale : null, variants: [{ sku: 'DZ-71', title: 'Red', price, stock: 1 }, { sku: 'DZ-72', title: 'Blue', price: price + 13, stock: 1 }] })
        const old = vendorPricing([m], NO_ROWS, shopOf({ pricePercent: percent })).reprice(m)
        const now = vendorPricing([m], NO_ROWS, shopOf({ priceRule: 'PERCENT', pricePercent: percent })).reprice(m)
        assert.deepEqual([now.price, now.salePrice, now.variants.map(v => v.price)], [old.price, old.salePrice, old.variants.map(v => v.price)], `${percent}% of Rs ${price}`)
      }
    }
  }
})

test('a new Daraz option on a product the seller priced takes a typed price, never Daraz\'s raw one', () => {
  const m = dz({ variants: [...dzVariants(), { sku: 'DZ-73', title: 'Green', price: 400, stock: 3 }] })
  const typed = stored({ priceRule: 'MANUAL', price: 1500, salePrice: null })
  const shop = shopOf({ priceRule: 'PERCENT', pricePercent: -8 })
  // The options carry their own typed prices: the new one takes the highest of them.
  const own = [{ sku: 'DZ-71', productSku: 'DZ-9900000701', price: 1500, darazPrice: 800 }, { sku: 'DZ-72', productSku: 'DZ-9900000701', price: 1750, darazPrice: 950 }]
  const priced = vendorPricing([m], { products: [typed], variants: own }, shop).reprice(m)
  assert.deepEqual(priced.variants.map(v => [v.sku, v.price]), [['DZ-71', 1500], ['DZ-72', 1750], ['DZ-73', 1750]])
  assert.equal(priced.price, 1500)
  // The options carry none (one typed price for the product): the new one carries none either, so it shows the product's.
  const flat = own.map(v => ({ ...v, price: null }))
  assert.deepEqual(vendorPricing([m], { products: [typed], variants: flat }, shop).reprice(m).variants.map(v => v.price), [null, null, null])
  // A product that had no options at all when it was priced.
  assert.deepEqual(vendorPricing([m], { products: [typed], variants: [] }, shop).reprice(m).variants.map(v => v.price), [null, null, null])
  // Another product's option prices are not this product's.
  const other = [{ sku: 'DZ-99', productSku: 'DZ-9900000999', price: 9999, darazPrice: 1 }]
  assert.deepEqual(vendorPricing([m], { products: [typed], variants: other }, shop).reprice(m).variants.map(v => v.price), [null, null, null])
  // The plan creates the new option at that price and moves no existing one.
  const row = { id: 'site-1', sku: m.sku, name: m.name, price: 1500, salePrice: null, salePriceExpiresAt: null, isActive: true, variants: [
    { id: 'v71', sku: 'DZ-71', price: 1500, isActive: true }, { id: 'v72', sku: 'DZ-72', price: 1750, isActive: true }] }
  const plan = planSync([priced], [row], { holdOver: Infinity, applyHeld: true })
  assert.deepEqual(plan.priceChanges, [])
  assert.deepEqual(plan.variantChanges.map(vc => [vc.create.map(v => [v.sku, v.price]), vc.priceUpdates.length]), [[[['DZ-73', 1750]], 0]])
})

test('an option Daraz brings back, or moves here from another product, is priced like a new one on a seller-priced product', () => {
  const m = dz({ variants: [...dzVariants(), { sku: 'DZ-73', title: 'Green', price: 400, stock: 3 }] })
  const typed = stored({ priceRule: 'MANUAL', price: 1500, salePrice: null })
  const shop = shopOf({ priceRule: 'PERCENT', pricePercent: -8 })
  const own = [{ sku: 'DZ-71', productSku: 'DZ-9900000701', price: 1500, darazPrice: 800, isActive: true }, { sku: 'DZ-72', productSku: 'DZ-9900000701', price: 1750, darazPrice: 950, isActive: true }]
  // Switched off on the site, with a price from before the seller's (and higher than any of theirs).
  const off = { sku: 'DZ-73', productSku: 'DZ-9900000701', price: 5000, darazPrice: 400, isActive: false }
  const back = vendorPricing([m], { products: [typed], variants: [...own, off] }, shop).reprice(m)
  assert.deepEqual(back.variants.map(v => [v.sku, v.price]), [['DZ-71', 1500], ['DZ-72', 1750], ['DZ-73', 1750]], 'not its old 5000, and not counted as the highest')
  // Held by another product of the shop: the upsert on sku will move it here.
  const elsewhere = { sku: 'DZ-73', productSku: 'DZ-9900000999', price: 300, darazPrice: 400, isActive: true }
  const moved = vendorPricing([m], { products: [typed], variants: [...own, elsewhere] }, shop).reprice(m)
  assert.deepEqual(moved.variants.map(v => v.price), [1500, 1750, 1750])
  // The plan switches the old row on at the typed price.
  const row = { id: 'site-1', sku: m.sku, name: m.name, price: 1500, salePrice: null, salePriceExpiresAt: null, isActive: true, variants: [
    { id: 'v71', sku: 'DZ-71', price: 1500, isActive: true }, { id: 'v72', sku: 'DZ-72', price: 1750, isActive: true }, { id: 'v73', sku: 'DZ-73', price: 5000, isActive: false }] }
  const [vc] = planSync([back], [row], { holdOver: Infinity, applyHeld: true }).variantChanges
  assert.deepEqual(vc.reactivate, [{ id: 'v73', sku: 'DZ-73' }])
  assert.deepEqual(vc.priceUpdates.map(u => [u.id, u.new]), [['v73', 1750]])
})

test('the catalog job stamps an option it switches back on or moves to another product', async () => {
  const { readFileSync } = await import('node:fs')
  const read = f => readFileSync(new URL(f, import.meta.url), 'utf8')
  // Switched back on.
  assert.match(read('./catalog-lib.mjs'), /UPDATE product_variants SET is_active = true, attached_at = now\(\) AT TIME ZONE 'UTC' WHERE id = \$1/)
  // The upsert on sku: an existing row (of this product, switched off, or of another product) is stamped; a fresh insert is not (created_at says it).
  const store = read('./store.mjs')
  assert.match(store, /ON CONFLICT \(sku\) DO UPDATE SET product_id = EXCLUDED\.product_id,[\s\S]*?is_active = true, attached_at = now\(\) AT TIME ZONE 'UTC',/)
  assert.doesNotMatch(store.slice(store.indexOf('INSERT INTO product_variants'), store.indexOf('ON CONFLICT (sku)')), /attached_at/)
  // The run reads whether each stored option is switched on.
  assert.match(read('./catalog-lib.mjs'), /v\.daraz_price AS "darazPrice", v\.is_active AS "isActive"/)
})
