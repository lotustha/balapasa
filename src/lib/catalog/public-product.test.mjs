import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PUBLIC_SHOP_SELECT, PUBLIC_PRODUCT_SELECT, PUBLIC_DETAIL_SELECT, PUBLIC_CARD_SELECT,
  PUBLIC_VARIANT_SELECT, PUBLIC_REVIEWS_SELECT, STAFF_ONLY_SELECT, STAFF_PRODUCT_SELECT,
  LEGACY_KEYS, LEGACY_DETAIL_KEYS, LEGACY_SLUG_KEYS, PRIVATE_KEYS,
  toPublicProduct, toPublicDetail, toCard, publicShop,
} from './public-product.ts'
import { readFileSync } from 'node:fs'

const now = new Date('2026-11-30T06:00:00Z')
const hours = n => new Date(now.getTime() + n * 3_600_000)

const shop = { id: 'shop-1', name: 'SEED Gadget House', slug: 'seed-gadget-house', logo: null, accent: null }

/** A row as PUBLIC_PRODUCT_SELECT returns it (invented). */
const listRow = (over = {}) => ({
  id: 'p1', name: 'SEED lamp', slug: 'seed-lamp-9920000001', description: '<p>A lamp.</p>',
  price: 1200, salePrice: 900, salePriceStartsAt: null, salePriceExpiresAt: null,
  saleInitialStock: 5, maxPerCustomerOnSale: null, isDealOfTheDay: false,
  stock: 7, images: ['/logo.png'], categoryId: 'c1', tags: ['lamp', '_import:x', 'desk'],
  isActive: true, isFeatured: false, isNew: true, isTaxable: false, trackInventory: true,
  freeDelivery: false, brand: null, sku: 'DZ-9920000001', weight: 0.4, length: null, width: null,
  height: null, videoUrl: null, aiFaqJson: null, kind: 'PHYSICAL', digitalDeliveryNote: null,
  planId: null, boughtTogetherIds: [], viewCount: 3, rating: 4.5, reviewCount: 2,
  shopId: 'shop-1', featuredByAdmin: false,
  createdAt: new Date('2026-11-01T00:00:00Z'), updatedAt: new Date('2026-11-02T00:00:00Z'),
  category: { name: 'Lighting', slug: 'lighting' },
  shop,
  ...over,
})

const variant = (over = {}) => ({
  id: 'v1', productId: 'p1', title: 'Red', sku: 'DZ-9920000011', price: 950, stock: 3, image: null,
  options: { Colour: 'Red' }, isActive: true, createdAt: new Date('2026-11-01T00:00:00Z'), ...over,
})

/** A row as PUBLIC_DETAIL_SELECT (plus the id route's reviews) returns it. */
const detailRow = (over = {}) => listRow({
  category: { id: 'c1', name: 'Lighting', slug: 'lighting', icon: null, image: null, color: '#16A34A', seoIntro: null },
  options: [{ id: 'o1', productId: 'p1', name: 'Colour', position: 0, values: ['Red', 'Blue'] }],
  variants: [variant(), variant({ id: 'v2', title: 'Blue', sku: 'DZ-9920000012', isActive: false })],
  plan: null,
  reviews: [
    { id: 'r1', userId: 'u1', productId: 'p1', rating: 5, comment: 'Good', createdAt: now, source: 'site',
      authorName: null, externalId: null, images: [], variant: null, user: { name: 'SEED buyer', avatar: null } },
    { id: 'r2', userId: null, productId: 'p1', rating: 4, comment: null, createdAt: now, source: 'daraz',
      authorName: 'SEED daraz buyer', externalId: 'x-1', images: [], variant: null, user: null },
    { id: 'r3', userId: null, productId: 'p1', rating: 4, comment: null, createdAt: now, source: 'daraz',
      authorName: null, externalId: 'x-2', images: [], variant: null, user: null },
  ],
  ...over,
})

const list = (row, over = {}) => toPublicProduct(row, { now, takingOrders: true, maskEndedSale: true, marketplace: true, ...over })
const detail = (row, over = {}) => toPublicDetail(row, { takingOrders: true, staff: false, canReview: false, bundleComponents: [], route: 'id', marketplace: true, ...over })

// ── With the switch off, a shop in a public answer is what it was before the look ──

test('with the switch off a public shop carries no accent, as before the look; with it on it does', () => {
  const tinted = { ...shop, accent: 'teal' }
  assert.deepEqual(publicShop(tinted, false), { id: 'shop-1', name: 'SEED Gadget House', slug: 'seed-gadget-house', logo: null })
  assert.deepEqual(publicShop(tinted, true), tinted)
  assert.equal(publicShop(null, false), null)
  assert.equal(publicShop(undefined, true), null)
  assert.ok(!('accent' in list(listRow({ shop: tinted }), { marketplace: false }).shop))
  assert.equal(list(listRow({ shop: tinted }), { marketplace: true }).shop.accent, 'teal')
  assert.ok(!('accent' in detail(detailRow({ shop: tinted }), { marketplace: false }).shop))
  assert.ok(!('accent' in detail(detailRow({ shop: tinted }), { marketplace: false, route: 'slug' }).shop))
  assert.ok(!('accent' in detail(detailRow({ shop: tinted }), { marketplace: false, staff: true }).shop))
})

test('the routes that hand out a raw shop pass it through publicShop', () => {
  for (const file of ['../../app/api/products/route.ts', '../../app/api/promotions/route.ts']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8')
    assert.ok(/publicShop\((p|row)\.shop, scope\.marketplace\)/.test(source), file)
    assert.ok(!/shop: p\.shop[,\s}]/.test(source), `${file} still hands out p.shop as read`)
  }
})

// ── The list shape ───────────────────────────────────────────────────────────

test('every key the apps read before is still there', () => {
  const out = list(listRow())
  for (const key of LEGACY_KEYS) assert.ok(key in out, `${key} is missing`)
  assert.equal(LEGACY_KEYS.length, 46)
  assert.deepEqual(out.shop, shop)
  assert.equal(out.takingOrders, true)
  assert.equal(list(listRow(), { takingOrders: false }).takingOrders, false)
  assert.deepEqual(out.category, { name: 'Lighting', slug: 'lighting' })
})

test('cost price, supplier, barcode and the low-stock threshold are null', () => {
  assert.deepEqual([...PRIVATE_KEYS], ['costPrice', 'supplierId', 'supplier', 'barcode', 'lowStockThreshold'])
  // Even when a caller hands over a row that carries them.
  const out = list(listRow({ costPrice: 500, supplierId: 's1', supplier: { id: 's1' }, barcode: '123', lowStockThreshold: 4 }))
  for (const key of PRIVATE_KEYS) assert.equal(out[key], null, key)
})

test('tags starting with an underscore are dropped and the rest keep their order', () => {
  assert.deepEqual(list(listRow()).tags, ['lamp', 'desk'])
  assert.deepEqual(list(listRow({ tags: [] })).tags, [])
})

test('a sale that has ended or not started is not sent', () => {
  const ended = list(listRow({ salePriceExpiresAt: hours(-1) }))
  assert.equal(ended.salePrice, null)
  assert.equal(ended.salePriceExpiresAt, null) // the list route blanks the date of an ended sale today
  const future = list(listRow({ salePriceStartsAt: hours(2), salePriceExpiresAt: hours(5) }))
  assert.equal(future.salePrice, null)
  assert.deepEqual(future.salePriceExpiresAt, hours(5)) // and keeps the date of one not started
  assert.equal(list(listRow({ salePriceExpiresAt: now })).salePrice, null) // ends exactly now: ended
})

test('a live sale is sent', () => {
  assert.equal(list(listRow()).salePrice, 900)
  const windowed = list(listRow({ salePriceStartsAt: hours(-1), salePriceExpiresAt: hours(1) }))
  assert.equal(windowed.salePrice, 900)
  assert.deepEqual(windowed.salePriceExpiresAt, hours(1))
  assert.equal(list(listRow({ salePriceStartsAt: now })).salePrice, 900) // starts exactly now: live
})

test('the list masks an ended sale only when told to', () => {
  const row = listRow({ salePriceExpiresAt: hours(-1) })
  const out = list(row, { maskEndedSale: false })
  assert.equal(out.salePrice, 900)
  assert.deepEqual(out.salePriceExpiresAt, hours(-1))
  assert.equal(list(listRow({ salePriceStartsAt: hours(2) }), { maskEndedSale: false }).salePrice, 900)
})

test('price stays a number and stock stays an integer', () => {
  const out = list(listRow())
  assert.equal(typeof out.price, 'number')
  assert.equal(out.price, 1200)
  assert.ok(Number.isInteger(out.stock))
  assert.ok(Number.isInteger(out.reviewCount))
  assert.ok(Array.isArray(out.images) && out.images.every(i => typeof i === 'string'))
  assert.ok(Array.isArray(out.tags) && out.tags.every(t => typeof t === 'string'))
})

test('slim blanks the description', () => {
  assert.equal(list(listRow(), { slim: true }).description, '')
  assert.equal(list(listRow()).description, '<p>A lamp.</p>')
})

test('a product featured by the admin reads as featured', () => {
  const out = list(listRow({ isFeatured: false, featuredByAdmin: true }))
  assert.equal(out.isFeatured, true)
  assert.ok(!('featuredByAdmin' in out))
  assert.equal(list(listRow({ isFeatured: true })).isFeatured, true)
  assert.equal(list(listRow()).isFeatured, false)
})

test('a product with no shop has a null shop, and the row is not changed', () => {
  const row = listRow({ shopId: null, shop: null })
  const copy = structuredClone(row)
  const out = list(row)
  assert.equal(out.shop, null)
  assert.deepEqual(row, copy)
})

// ── The card ─────────────────────────────────────────────────────────────────

test('the card has no shop unless the marketplace is on', () => {
  assert.ok(!('shop' in toCard(listRow(), { marketplace: false, tracked: true })))
  assert.deepEqual(toCard(listRow(), { marketplace: true, tracked: true }).shop, shop)
})

test('the card carries trackInventory only when asked and its sale price as stored', () => {
  const ended = listRow({ salePriceExpiresAt: hours(-1), trackInventory: false })
  const tracked = toCard(ended, { marketplace: false, tracked: true })
  assert.equal(tracked.trackInventory, false)
  assert.equal(tracked.salePrice, 900)
  const plain = toCard(ended, { marketplace: false, tracked: false })
  assert.ok(!('trackInventory' in plain))
  assert.equal(plain.salePrice, 900)
  assert.deepEqual(Object.keys(plain).sort(), [
    'brand', 'category', 'id', 'images', 'isFeatured', 'isNew', 'name', 'price', 'rating', 'reviewCount', 'salePrice', 'slug', 'stock',
  ])
  assert.equal(toCard(listRow({ featuredByAdmin: true }), { marketplace: false, tracked: false }).isFeatured, true)
})

test('a card asked for without the sale window is what it was', () => {
  const rows = [
    listRow(),
    listRow({ salePriceExpiresAt: hours(-1) }),
    listRow({ salePriceStartsAt: hours(2), salePriceExpiresAt: hours(5) }),
    listRow({ salePriceExpiresAt: hours(5) }),
  ]
  for (const row of rows) {
    for (const opts of [{ marketplace: false, tracked: false }, { marketplace: true, tracked: true }]) {
      const card = toCard(row, opts)
      assert.ok(!('saleEndsAt' in card))
      assert.equal(card.salePrice, 900)
      assert.deepEqual(card, toCard(row, { ...opts, now }))
    }
  }
})

test('with it, a live sale carries its end and a sale outside its dates is left out', () => {
  const win = (row, over = {}) => toCard(row, { marketplace: false, tracked: false, saleWindow: true, now, ...over })
  // Live, with an end: the price and its end as an ISO time.
  const live = win(listRow({ salePriceStartsAt: hours(-3), salePriceExpiresAt: hours(5) }))
  assert.equal(live.salePrice, 900)
  assert.equal(live.saleEndsAt, hours(5).toISOString())
  // Live, with no end: the price, no end.
  const open = win(listRow())
  assert.equal(open.salePrice, 900)
  assert.ok(!('saleEndsAt' in open))
  // Over, or not started: no sale price and no end.
  for (const row of [
    listRow({ salePriceExpiresAt: hours(-1) }),
    listRow({ salePriceExpiresAt: now }),
    listRow({ salePriceStartsAt: hours(2), salePriceExpiresAt: hours(5) }),
  ]) {
    const card = win(row)
    assert.equal(card.salePrice, null)
    assert.ok(!('saleEndsAt' in card))
  }
  // No sale price, or one that is not lower: nothing to time.
  assert.ok(!('saleEndsAt' in win(listRow({ salePrice: null, salePriceExpiresAt: hours(5) }))))
  assert.ok(!('saleEndsAt' in win(listRow({ salePrice: 1200, salePriceExpiresAt: hours(5) }))))
  // Everything else on the card is as without the window.
  const rest = { ...live }
  delete rest.saleEndsAt
  assert.deepEqual(rest, toCard(listRow({ salePriceStartsAt: hours(-3), salePriceExpiresAt: hours(5) }), { marketplace: false, tracked: false }))
})

// ── The selects ──────────────────────────────────────────────────────────────

test('the select never names a private column', () => {
  const never = [
    'costPrice', 'supplierId', 'supplier', 'barcode', 'lowStockThreshold', 'contentHash', 'rankScore',
    'darazItemId', 'darazCategoryId', 'darazSkuId', 'aiDescAt', 'aiFaqAt', 'reviewsCheckedAt',
  ]
  const selects = { PUBLIC_PRODUCT_SELECT, PUBLIC_DETAIL_SELECT, PUBLIC_CARD_SELECT, PUBLIC_VARIANT_SELECT }
  for (const [name, select] of Object.entries(selects)) {
    for (const key of never) assert.ok(!(key in select), `${name} names ${key}`)
  }
  for (const key of never) assert.ok(!(key in PUBLIC_DETAIL_SELECT.variants.select), `the detail's variants name ${key}`)
  assert.deepEqual(PUBLIC_SHOP_SELECT, { id: true, name: true, slug: true, logo: true, accent: true })
  assert.deepEqual(PUBLIC_PRODUCT_SELECT.shop, { select: PUBLIC_SHOP_SELECT })
  assert.deepEqual(PUBLIC_PRODUCT_SELECT.category, { select: { name: true, slug: true } })
  assert.deepEqual(Object.keys(PUBLIC_CARD_SELECT).sort(), [
    'brand', 'category', 'featuredByAdmin', 'id', 'images', 'isFeatured', 'isNew', 'name', 'price', 'rating', 'reviewCount',
    'salePrice', 'salePriceExpiresAt', 'salePriceStartsAt', 'shop', 'shopId', 'slug', 'stock', 'trackInventory',
  ])
  // Every value is `true` or a nested select: nothing is a bare relation include.
  for (const select of Object.values(selects)) {
    for (const [key, value] of Object.entries(select)) assert.ok(value === true || typeof value.select === 'object', key)
  }
})

test('every legacy key is either selected or deliberately empty', () => {
  const unselected = LEGACY_KEYS.filter(k => !(k in PUBLIC_PRODUCT_SELECT))
  assert.deepEqual(unselected.sort(), ['aiDescAt', 'aiFaqAt', 'barcode', 'costPrice', 'lowStockThreshold', 'reviewsCheckedAt', 'supplierId'])
  // Staff mode reads exactly those on top, so staff answers keep them real.
  assert.deepEqual(Object.keys(STAFF_ONLY_SELECT).sort(), unselected.sort())
  for (const key of LEGACY_KEYS) assert.ok(key in STAFF_PRODUCT_SELECT, key)
  for (const key of ['shopId', 'featuredByAdmin', 'shop']) assert.ok(key in STAFF_PRODUCT_SELECT, key)
  const out = list(listRow())
  for (const key of ['aiDescAt', 'aiFaqAt', 'reviewsCheckedAt']) assert.equal(out[key], null)
})

// ── The detail shape ─────────────────────────────────────────────────────────

test('the detail shape keeps options, variants, plan, reviews, canReview and bundleComponents', () => {
  const out = detail(detailRow(), { canReview: true, bundleComponents: [{ componentProductId: 'p2', quantity: 1 }] })
  for (const key of LEGACY_DETAIL_KEYS) assert.ok(key in out, `${key} is missing`)
  for (const key of ['options', 'variants', 'plan', 'reviews', 'canReview', 'bundleComponents']) assert.ok(key in out, key)
  assert.equal(LEGACY_DETAIL_KEYS.length, 53)
  assert.equal(out.canReview, true)
  assert.deepEqual(out.bundleComponents, [{ componentProductId: 'p2', quantity: 1 }])
  assert.equal(out.options.length, 1)
  assert.deepEqual(Object.keys(out.options[0]).sort(), ['id', 'name', 'position', 'productId', 'values'])
  assert.deepEqual(Object.keys(out.category).sort(), ['color', 'icon', 'id', 'image', 'name', 'seoIntro', 'slug'])
  assert.equal(out.plan, null)
  assert.deepEqual(out.shop, shop)
  assert.equal(out.takingOrders, true)
  for (const key of ['category', 'options', 'variants', 'plan']) assert.ok(key in PUBLIC_DETAIL_SELECT, key)
  assert.deepEqual(Object.keys(PUBLIC_DETAIL_SELECT.plan.select).sort(), [
    'amount', 'createdAt', 'description', 'id', 'image', 'interval', 'intervalCount', 'isActive', 'name', 'trialDays', 'updatedAt',
  ])
  assert.deepEqual(Object.keys(PUBLIC_REVIEWS_SELECT.select).sort(), [
    'authorName', 'comment', 'createdAt', 'externalId', 'id', 'images', 'productId', 'rating', 'source', 'user', 'userId', 'variant',
  ])
  assert.equal(PUBLIC_REVIEWS_SELECT.take, 10)
  assert.deepEqual(PUBLIC_REVIEWS_SELECT.orderBy, { createdAt: 'desc' })
})

test('the slug route\'s detail keeps options, variants, plan and canReview', () => {
  const row = detailRow()
  delete row.reviews // the slug route does not read them
  const out = detail(row, { route: 'slug', bundleComponents: undefined })
  for (const key of LEGACY_SLUG_KEYS) assert.ok(key in out, `${key} is missing`)
  for (const key of ['options', 'variants', 'plan', 'canReview']) assert.ok(key in out, key)
  assert.equal(LEGACY_SLUG_KEYS.length, 51)
  assert.ok(!('reviews' in out))
  assert.ok(!('bundleComponents' in out))
})

test('the detail sends every variant, inactive ones too, with the fields it has today', () => {
  const out = detail(detailRow({
    variants: [variant({ darazSkuId: '9920000011', darazItemId: '9920000001' }), variant({ id: 'v2', isActive: false })],
  }))
  assert.equal(out.variants.length, 2)
  assert.deepEqual(out.variants.map(v => v.isActive), [true, false])
  for (const v of out.variants) {
    assert.deepEqual(Object.keys(v).sort(), ['createdAt', 'id', 'image', 'isActive', 'options', 'price', 'productId', 'sku', 'stock', 'title'])
  }
  assert.deepEqual(Object.keys(PUBLIC_VARIANT_SELECT).sort(), ['createdAt', 'id', 'image', 'isActive', 'options', 'price', 'productId', 'sku', 'stock', 'title'])
  assert.deepEqual(PUBLIC_DETAIL_SELECT.variants, { select: PUBLIC_VARIANT_SELECT }) // no `where`: inactive ones come too
})

test('a Daraz review with no account gets the fallback user', () => {
  const out = detail(detailRow())
  assert.deepEqual(out.reviews.map(r => r.user), [
    { name: 'SEED buyer', avatar: null },
    { name: 'SEED daraz buyer', avatar: null },
    { name: 'Daraz buyer', avatar: null },
  ])
  assert.deepEqual(Object.keys(out.reviews[1]).sort(), [
    'authorName', 'comment', 'createdAt', 'externalId', 'id', 'images', 'productId', 'rating', 'source', 'user', 'userId', 'variant',
  ])
})

test('the detail sends an ended sale price as stored', () => {
  const out = detail(detailRow({ salePriceExpiresAt: hours(-1) }))
  assert.equal(out.salePrice, 900)
  assert.deepEqual(out.salePriceExpiresAt, hours(-1))
  const slug = detail(detailRow({ salePriceStartsAt: hours(3) }), { route: 'slug' })
  assert.equal(slug.salePrice, 900)
})

test('the detail\'s supplier and cost price are null for a customer and the cost price is real for staff', () => {
  const staffOnly = {
    costPrice: 500, supplierId: 's1', barcode: '123', lowStockThreshold: 4,
    aiDescAt: now, aiFaqAt: null, reviewsCheckedAt: now, supplier: { id: 's1', name: 'SEED supplier' },
  }
  const row = detailRow({ ...staffOnly, featuredByAdmin: true })

  const customer = detail(row)
  for (const key of PRIVATE_KEYS) assert.equal(customer[key], null, key)
  for (const key of ['aiDescAt', 'aiFaqAt', 'reviewsCheckedAt']) assert.equal(customer[key], null, key)
  assert.deepEqual(customer.tags, ['lamp', 'desk'])
  assert.equal(customer.isFeatured, true)
  assert.ok(!('featuredByAdmin' in customer))
  assert.equal(detail(row, { route: 'slug' }).costPrice, null)

  // Staff get what the edit form reads today, untouched, plus the three additions.
  const staff = detail(row, { staff: true })
  assert.equal(staff.costPrice, 500)
  assert.deepEqual(staff.supplier, { id: 's1', name: 'SEED supplier' })
  assert.equal(staff.supplierId, 's1')
  assert.equal(staff.barcode, '123')
  assert.equal(staff.lowStockThreshold, 4)
  assert.deepEqual(staff.aiDescAt, now)
  assert.deepEqual(staff.tags, ['lamp', '_import:x', 'desk'])
  assert.equal(staff.isFeatured, false)
  assert.equal(staff.featuredByAdmin, true)
  assert.equal(staff.shopId, 'shop-1')
  assert.deepEqual(staff.shop, shop)
  for (const key of LEGACY_DETAIL_KEYS) assert.ok(key in staff, `${key} is missing for staff`)
})
