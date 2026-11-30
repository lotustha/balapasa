import test from 'node:test'
import assert from 'node:assert/strict'
import {
  WEIGHTS, STANDING, MIN_OTHERS, OUTLIER_BELOW, NEW_SHOP_DAYS, NEW_SHOP_LIFT, FEATURED_PRODUCT_LIFT,
  FEATURED_SHOP_LIFT, FOLLOW_LIFT, PER_SHOP_IN_ROW,
  paidPrice, shownPrice, landedPrice, groupKey, median, othersMedians, priceScore, salesScore, ratingScore,
  newShopLift, rankScore, isInStock, compareRanked, diversify,
} from './rank.mjs'

const NOW = new Date('2026-12-01T06:00:00Z')
const DAY = 86_400_000
const daysAgo = n => new Date(NOW.getTime() - n * DAY)
const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message ?? 'value'}: ${actual} is not ${expected}`)

const DELIVERY = { now: NOW, standardFee: 100, freeOver: 5000 }
const LONG_AGO = daysAgo(400)

test('the constants are the ones the spec gives', () => {
  assert.deepEqual(WEIGHTS, { price: 0.30, sales: 0.25, rating: 0.20, standing: 0.25 })
  assert.deepEqual(STANDING, { NEW: 0.25, RISING: 0.5, TRUSTED: 0.75, TOP: 1 })
  assert.deepEqual(
    [MIN_OTHERS, OUTLIER_BELOW, NEW_SHOP_DAYS, NEW_SHOP_LIFT, FEATURED_PRODUCT_LIFT, FEATURED_SHOP_LIFT, FOLLOW_LIFT, PER_SHOP_IN_ROW],
    [5, 0.3, 28, 15, 10, 5, 8, 3],
  )
})

// ── The price ────────────────────────────────────────────────────────────────

test('the paid price is the sale price only while the sale is live and lower', () => {
  const p = { price: 1000, salePrice: 800, salePriceStartsAt: null, salePriceExpiresAt: null }
  assert.equal(paidPrice(p, NOW), 800)
  assert.equal(paidPrice({ ...p, salePrice: null }, NOW), 1000)
  assert.equal(paidPrice({ ...p, salePrice: 1200 }, NOW), 1000, 'a sale price above the price is not a sale')
  assert.equal(paidPrice({ ...p, salePrice: 1000 }, NOW), 1000)
  assert.equal(paidPrice({ ...p, salePriceExpiresAt: daysAgo(1) }, NOW), 1000, 'an ended sale')
  assert.equal(paidPrice({ ...p, salePriceStartsAt: daysAgo(-1) }, NOW), 1000, 'a sale that has not started')
  assert.equal(paidPrice({ ...p, salePriceStartsAt: daysAgo(1), salePriceExpiresAt: daysAgo(-1) }, NOW), 800)
  assert.equal(paidPrice({ ...p, salePriceExpiresAt: daysAgo(-1).toISOString() }, NOW), 800, 'dates may arrive as text')
})

const variant = (price, over = {}) => ({ price, stock: 5, isActive: true, ...over })

test('a bait variant does not raise the price score', () => {
  const bait = { price: 10, salePrice: null, trackInventory: true, variants: [variant(10), variant(1500), variant(1500)] }
  const honest = { price: 1500, salePrice: null, trackInventory: true, variants: [] }
  assert.equal(shownPrice(bait, NOW), 1500)
  assert.equal(shownPrice(honest, NOW), 1500)
  near(priceScore(landedPrice(bait, DELIVERY), 1600), priceScore(landedPrice(honest, DELIVERY), 1600))
})

test('one bait variant of two does not raise the price score', () => {
  // "Cable only / with charger": the commonest shape. An average of the two would halve the scored price.
  const bait = { price: 10, salePrice: null, trackInventory: true, variants: [variant(10, { stock: 1 }), variant(1500)] }
  const honest = { price: 1500, salePrice: null, trackInventory: true, variants: [] }
  assert.equal(shownPrice(bait, NOW), 1500)
  near(priceScore(landedPrice(bait, DELIVERY), 1600), priceScore(landedPrice(honest, DELIVERY), 1600))
  near(priceScore(landedPrice(bait, DELIVERY), 1600), 0.5)
  // Two baits of four do no better.
  assert.equal(shownPrice({ ...bait, variants: [variant(10), variant(10), variant(1500), variant(1500)] }, NOW), 1500)
})

test('a sold-out or inactive variant is not part of the shown price', () => {
  const p = { price: 10, salePrice: null, trackInventory: true, variants: [variant(10, { stock: 0 }), variant(20, { isActive: false }), variant(900), variant(1100)] }
  // Two left to pick, 900 and 1100: the upper of the two, never their average.
  assert.equal(shownPrice(p, NOW), 1100)
  // Not tracked: stock numbers mean nothing, so every active variant counts.
  assert.equal(shownPrice({ ...p, trackInventory: false }, NOW), 900)
  // Nothing left to pick: the product's own paid price.
  assert.equal(shownPrice({ ...p, variants: [variant(900, { stock: 0 })] }, NOW), 10)
})

test("a variant with no price of its own counts at the product's paid price", () => {
  const p = { price: 1000, salePrice: 600, trackInventory: true, variants: [variant(null), variant(null), variant(5000)] }
  assert.equal(shownPrice(p, NOW), 600)
  assert.equal(shownPrice({ ...p, salePrice: null }, NOW), 1000)
})

test('a product with no variants shows its paid price', () => {
  assert.equal(shownPrice({ price: 750, salePrice: 500, trackInventory: true, variants: [] }, NOW), 500)
  assert.equal(shownPrice({ price: 750, salePrice: null }, NOW), 750)
})

test('delivery is free above the threshold and the standard charge otherwise, and the free-delivery flag changes nothing', () => {
  const cheap = { price: 900, salePrice: null, variants: [] }
  assert.equal(landedPrice(cheap, DELIVERY), 1000)
  assert.equal(landedPrice({ ...cheap, price: 5000 }, DELIVERY), 5000, 'at the threshold delivery is free')
  assert.equal(landedPrice({ ...cheap, price: 4999 }, DELIVERY), 5099)
  assert.equal(landedPrice({ ...cheap, freeDelivery: true }, DELIVERY), landedPrice({ ...cheap, freeDelivery: false }, DELIVERY))
})

test("a price at the others' median scores 0.5, half of it 1, one and a half times it 0", () => {
  near(priceScore(100, 100), 0.5)
  near(priceScore(50, 100), 1)
  near(priceScore(150, 100), 0)
  near(priceScore(400, 100), 0, 'never below 0')
  near(priceScore(75, 100), 0.75)
})

test('with no median the score is 0.5', () => {
  assert.equal(priceScore(100, null), 0.5)
  assert.equal(priceScore(1, null), 0.5)
})

test('an outlier far below the others is not rewarded', () => {
  assert.equal(priceScore(29, 100), 0.5)
  assert.equal(priceScore(30, 100), 1)
})

test('the group is the Daraz leaf category, or the site category when that is unknown', () => {
  assert.equal(groupKey({ darazCategoryId: '10000345', categoryId: 'cat1' }), '10000345')
  assert.equal(groupKey({ darazCategoryId: null, categoryId: 'cat1' }), 'c:cat1')
})

test('the median of nothing is null', () => {
  assert.equal(median([]), null)
  assert.equal(median([3]), 3)
  assert.equal(median([9, 1, 5]), 5)
  assert.equal(median([4, 1, 3, 2]), 2.5)
})

const listing = (id, shopKey, landed, group = 'g') => ({ id, shopKey, group, landed })
const fiveOfB = [100, 200, 300, 400, 500].map((n, i) => listing(`b${i}`, 'B', n))

test('one shop cannot move its own group median', () => {
  const a = listing('a0', 'A', 250)
  const before = othersMedians([a, ...fiveOfB])
  const flood = Array.from({ length: 20 }, (_, i) => listing(`a-cheap-${i}`, 'A', 5))
  const after = othersMedians([a, ...flood, ...fiveOfB])
  assert.equal(before.get('a0'), 300)
  assert.equal(after.get('a0'), 300, "A's own listings moved A's median")
  // The other shop is measured against them: 21 of A's listings, twenty of them at 5.
  assert.equal(before.get('b0'), null, 'one product of another shop is no comparison')
  assert.equal(after.get('b0'), 5)
})

test('fewer than five products of other shops means no comparison', () => {
  const a = listing('a0', 'A', 250)
  assert.equal(othersMedians([a, ...fiveOfB.slice(0, 4)]).get('a0'), null)
  assert.equal(othersMedians([a, ...fiveOfB]).get('a0'), 300)
  // Another group's products are not "others".
  assert.equal(othersMedians([a, ...fiveOfB.map(b => ({ ...b, group: 'other' }))]).get('a0'), null)
})

test('a group holding one shop only has no comparison', () => {
  const medians = othersMedians(Array.from({ length: 12 }, (_, i) => listing(`h${i}`, 'house', 100 + i)))
  assert.equal(medians.size, 12)
  for (const m of medians.values()) assert.equal(m, null)
})

// ── The other parts ──────────────────────────────────────────────────────────

test('no delivered orders score 0 and fifty score 1, and more than fifty still 1', () => {
  assert.equal(salesScore(0), 0)
  near(salesScore(50), 1)
  assert.equal(salesScore(5000), 1)
  near(salesScore(1), Math.log(2) / Math.log(51))
})

test('no reviews rate 0.7, and five stars from 95 reviews rate 0.985', () => {
  near(ratingScore(0, 0), 0.7)
  near(ratingScore(5, 95), 0.985)
})

test('the new-shop lift is 15 on the first public day, 7.5 after 14 days and 0 from day 28', () => {
  near(newShopLift(NOW, NOW), 15)
  near(newShopLift(daysAgo(14), NOW), 7.5)
  assert.equal(newShopLift(daysAgo(28), NOW), 0)
  assert.equal(newShopLift(daysAgo(300), NOW), 0)
  near(newShopLift(daysAgo(14).toISOString(), NOW), 7.5, 'the date may arrive as text')
})

test('a shop that was never public gets no lift', () => {
  assert.equal(newShopLift(null, NOW), 0)
  assert.equal(newShopLift(undefined, NOW), 0)
})

test('a shop listed 40 days ago that became public today gets the full 15', () => {
  // The function is given the first public moment and no listing date at all.
  assert.equal(newShopLift.length, 2)
  near(newShopLift(NOW, NOW), 15)
})

const exampleOne = { price: priceScore(100, 100), sales: salesScore(0), rating: ratingScore(0, 0), tier: 'NEW', publicSince: LONG_AGO, productFeatured: false, shopFeatured: false }

test('worked example one: median price, no sales, no reviews, a NEW shop public long ago scores 35.25', () => {
  near(rankScore(exampleOne, NOW), 35.25)
})

test('worked example two: half the median, 50 delivered orders, 5 stars from 95 reviews, a TOP shop scores 99.7', () => {
  near(rankScore({ ...exampleOne, price: priceScore(50, 100), sales: salesScore(50), rating: ratingScore(5, 95), tier: 'TOP' }, NOW), 99.7)
})

test('worked example three: example one in a shop public for 14 days scores 42.75', () => {
  near(rankScore({ ...exampleOne, publicSince: daysAgo(14) }, NOW), 42.75)
})

test('worked example four: a quarter of the median scores as example one, 35.25', () => {
  near(rankScore({ ...exampleOne, price: priceScore(25, 100) }, NOW), 35.25)
})

test('a product featured by the admin gains 10 and a featured shop 5 more', () => {
  near(rankScore({ ...exampleOne, productFeatured: true }, NOW), 45.25)
  near(rankScore({ ...exampleOne, shopFeatured: true }, NOW), 40.25)
  near(rankScore({ ...exampleOne, productFeatured: true, shopFeatured: true }, NOW), 50.25)
  near(rankScore({ ...exampleOne, sponsored: 3 }, NOW), 38.25, 'the sponsored input is added as given')
})

test("the platform's shop gets no term of its own", () => {
  // The function takes no shop identity: anything else on the input changes nothing.
  const asHouse = { ...exampleOne, shopId: 'house', isPlatform: true, slug: 'trendwave', isFeatured: true }
  const asSeller = { ...exampleOne, shopId: 'seller', isPlatform: false, slug: 'someone', isFeatured: false }
  assert.equal(rankScore(asHouse, NOW), rankScore(asSeller, NOW))
})

test('the score is not rounded, and each tier is worth its standing', () => {
  near(rankScore({ ...exampleOne, tier: 'RISING' }, NOW), 41.5)
  near(rankScore({ ...exampleOne, tier: 'TRUSTED' }, NOW), 47.75)
  near(rankScore({ ...exampleOne, tier: 'TOP' }, NOW), 54)
  near(rankScore({ ...exampleOne, price: 0.123456 }, NOW), 100 * (0.3 * 0.123456 + 0.14 + 0.0625))
})

// ── The order ────────────────────────────────────────────────────────────────

test('sold out is the rule of the storefront: tracked and nothing left', () => {
  assert.equal(isInStock({ stock: 0, trackInventory: true }), false)
  assert.equal(isInStock({ stock: 0 }), false, 'unknown tracking counts as tracked')
  assert.equal(isInStock({ stock: 0, trackInventory: false }), true)
  assert.equal(isInStock({ stock: 3, trackInventory: true }), true)
})

const item = (id, over = {}) => ({ id, inStock: true, score: 0, createdAt: new Date('2026-01-01T00:00:00Z'), ...over })
const ids = list => list.map(i => i.id)

test('a sold-out product sorts below an in-stock one even with 130 points against 0', () => {
  const list = [item('sold', { inStock: false, score: 130 }), item('have', { score: 0 })]
  assert.deepEqual(ids(list.sort(compareRanked)), ['have', 'sold'])
})

test('a sold-out product of a followed shop still sorts below an in-stock product of a shop not followed', () => {
  const list = [item('followed', { inStock: false, score: 0 + FOLLOW_LIFT }), item('other', { score: 0 })]
  assert.deepEqual(ids(list.sort(compareRanked)), ['other', 'followed'])
})

test('in search a better match beats a higher score', () => {
  const list = [item('loose', { tier: 3, score: 120 }), item('exact', { tier: 4, score: 10 })]
  assert.deepEqual(ids(list.sort(compareRanked)), ['exact', 'loose'])
  // Where no tier is given (a plain list) the score decides.
  assert.deepEqual(ids([item('low', { score: 10 }), item('high', { score: 120 })].sort(compareRanked)), ['high', 'low'])
  // A closer spelling decides only between equal tiers and scores.
  const close = [item('far', { tier: 2, score: 5, closeness: 0.4 }), item('near', { tier: 2, score: 5, closeness: 0.9 })]
  assert.deepEqual(ids(close.sort(compareRanked)), ['near', 'far'])
})

test('equal items always come out in the same order', () => {
  const older = new Date('2026-01-01T00:00:00Z'), newer = new Date('2026-02-01T00:00:00Z')
  const a = item('a', { createdAt: older }), b = item('b', { createdAt: older }), c = item('c', { createdAt: newer })
  for (const start of [[a, b, c], [c, b, a], [b, c, a], [b, a, c]]) {
    assert.deepEqual(ids([...start].sort(compareRanked)), ['c', 'a', 'b'])
  }
  // Dates may arrive as text.
  assert.deepEqual(ids([item('x', { createdAt: older.toISOString() }), item('y', { createdAt: newer.toISOString() })].sort(compareRanked)), ['y', 'x'])
})

const ranked = shops => shops.map((shopId, i) => ({ id: `p${i}`, shopId }))

test('a row takes at most three per shop when there are others to show', () => {
  const items = ranked(['A', 'A', 'A', 'A', 'A', 'B', 'B', 'C', null, null, null, null, 'D', 'E'])
  const row = diversify(items, { take: 8 })
  assert.deepEqual(ids(row), ['p0', 'p1', 'p2', 'p5', 'p6', 'p7', 'p8', 'p9'])
  // Products with no shop count as one shop.
  assert.deepEqual(ids(diversify(ranked([null, null, null, null, 'B']), { take: 4 })), ['p0', 'p1', 'p2', 'p4'])
  assert.deepEqual(ids(diversify(items, { perShop: 1, take: 3 })), ['p0', 'p5', 'p7'])
})

test('a row with one shop is filled from that shop', () => {
  const items = ranked(Array(12).fill('A'))
  assert.deepEqual(ids(diversify(items, { take: 8 })), ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'])
  // Too few of the others: the next best of the full shops fill the row.
  assert.deepEqual(ids(diversify(ranked(['A', 'A', 'A', 'A', 'A', 'B']), { take: 5 })).sort(), ['p0', 'p1', 'p2', 'p3', 'p5'])
  assert.deepEqual(ids(diversify(ranked(['A', 'A']), { take: 8 })), ['p0', 'p1'], 'fewer than the row holds')
})

test('the order inside the row is the ranked order', () => {
  // p3 is taken only as a filler, and still comes before p4, which ranks below it.
  const row = diversify(ranked(['A', 'A', 'A', 'A', 'B']), { take: 5 })
  assert.deepEqual(ids(row), ['p0', 'p1', 'p2', 'p3', 'p4'])
  const short = diversify(ranked(['A', 'A', 'A', 'A', 'A', 'B', 'C']), { take: 6 })
  assert.deepEqual(ids(short), ['p0', 'p1', 'p2', 'p3', 'p5', 'p6'])
})
