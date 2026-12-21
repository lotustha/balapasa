import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LIVE_KEY, TIER_LIMITS, TIER_LABELS, STALE_AFTER_DAYS, BUYER_DAILY_CAP,
  nepalDay, isOverLimit, isStale, shopState, orderBlock, nextPublicSince, orderIsReal,
  parseShopCatalogPatch, buildScope, blockFor, canOpen, shopTaking,
  buyerKeyOf, countsOnShopDay,
} from './shop-state.ts'
import * as shopStateModule from './shop-state.ts'
const { CHECKOUT_KEY, SELLING_STALE_HOURS, whySelling } = shopStateModule

test('one buyer is one key, however the phone number is typed', () => {
  assert.equal(buyerKeyOf(null, '+977 9812345678'), 'phone:9812345678')
  assert.equal(buyerKeyOf(null, '9812345678'), 'phone:9812345678')
  assert.equal(buyerKeyOf(null, '981-234-5678'), 'phone:9812345678')
  assert.equal(buyerKeyOf(null, '00977-9812345678'), 'phone:9812345678')
  assert.equal(buyerKeyOf('user-1', '9812345678'), 'user-1')
  assert.equal(buyerKeyOf(null, ''), null)
  assert.equal(buyerKeyOf(null, null), null)
  assert.equal(buyerKeyOf(null, 'n/a'), null)
})

test("till (POS) sales never count toward a shop's online day", () => {
  assert.equal(countsOnShopDay({ status: 'CONFIRMED', paymentStatus: 'UNPAID', source: 'POS' }), false)
  assert.equal(countsOnShopDay({ status: 'DELIVERED', paymentStatus: 'PAID', source: 'POS' }), false)
  assert.equal(countsOnShopDay({ status: 'CONFIRMED', paymentStatus: 'UNPAID', source: 'ONLINE' }), true)
  assert.equal(countsOnShopDay({ status: 'CANCELLED', paymentStatus: 'PAID', source: 'ONLINE' }), false)
  assert.equal(countsOnShopDay({ status: 'PENDING', paymentStatus: 'UNPAID', source: 'ONLINE' }), false)
})

const now = new Date('2026-11-29T06:00:00Z')
const daysAgo = n => new Date(now.getTime() - n * 86_400_000)

/** A listed, active shop of an active outside vendor, copied an hour ago, with no limit. */
const vendorShop = (over = {}) => ({
  status: 'ACTIVE', listed: true, vendorStatus: 'ACTIVE', isPlatform: false,
  dailyOrderLimit: null, ordersToday: 0, catalogSyncedAt: daysAgo(1 / 24), ...over,
})
/** The platform's own shop: listed, never copied by the vendor job. */
const platformShop = (over = {}) => vendorShop({ isPlatform: true, catalogSyncedAt: null, ...over })

const state = (facts, live) => shopState(facts, live, now)

test('the exact strings and numbers other code depends on', () => {
  assert.equal(LIVE_KEY, 'VENDOR_LISTINGS_LIVE')
  assert.deepEqual(TIER_LIMITS, { NEW: 10, RISING: 30, TRUSTED: 100, TOP: null })
  assert.deepEqual(TIER_LABELS, { NEW: 'New seller', RISING: 'Rising seller', TRUSTED: 'Trusted seller', TOP: 'Top seller' })
  assert.equal(STALE_AFTER_DAYS, 3)
  assert.equal(BUYER_DAILY_CAP, 2)
})

// ── The day and the limit ────────────────────────────────────────────────────

test('18:14 UTC is still the same Nepal day and 18:15 UTC is the next one', () => {
  assert.equal(nepalDay(new Date('2026-11-29T18:14:59Z')), '2026-11-29')
  assert.equal(nepalDay(new Date('2026-11-29T18:15:00Z')), '2026-11-30')
})

test('no limit is never over, nine of ten is not, ten of ten is', () => {
  assert.equal(isOverLimit(null, 0), false)
  assert.equal(isOverLimit(null, 5000), false)
  assert.equal(isOverLimit(10, 9), false)
  assert.equal(isOverLimit(10, 10), true)
  assert.equal(isOverLimit(10, 11), true)
})

// ── Shop state ───────────────────────────────────────────────────────────────

test('a vendor shop is hidden while listings are not live, whatever else is true', () => {
  for (const over of [{}, { dailyOrderLimit: 10, ordersToday: 10 }, { status: 'PAUSED' }, { catalogSyncedAt: null }, { dailyOrderLimit: 100 }]) {
    assert.deepEqual(state(vendorShop(over), false), { state: 'hidden', reason: null })
    assert.equal(orderBlock(vendorShop(over), false, now), 'hidden')
  }
})

test('the platform shop is open with listings not live', () => {
  assert.deepEqual(state(platformShop(), false), { state: 'open', reason: null })
})

test('the platform shop at its limit stays open while listings are not live', () => {
  const f = platformShop({ dailyOrderLimit: 10, ordersToday: 10 })
  assert.deepEqual(state(f, false), { state: 'open', reason: null })
  assert.equal(orderBlock(f, false, now), null)
})

test('the platform shop at its limit is closed once listings are live', () => {
  const f = platformShop({ dailyOrderLimit: 10, ordersToday: 10 })
  assert.deepEqual(state(f, true), { state: 'closed', reason: 'limit' })
  assert.equal(orderBlock(f, true, now), 'closed')
})

test('no shop is ever closed while listings are not live', () => {
  const table = []
  for (const make of [vendorShop, platformShop]) {
    for (const status of ['ACTIVE', 'PAUSED', 'ARCHIVED']) {
      for (const listed of [true, false]) {
        for (const limit of [[null, 0], [10, 10], [10, 50], [1, 0]]) {
          for (const catalogSyncedAt of [null, daysAgo(10), daysAgo(1)]) {
            table.push(make({ status, listed, dailyOrderLimit: limit[0], ordersToday: limit[1], catalogSyncedAt }))
          }
        }
      }
    }
  }
  assert.equal(table.length, 144)
  for (const f of table) assert.notEqual(state(f, false).state, 'closed', JSON.stringify(f))
  // And the table is not vacuous: with listings live some of these are closed.
  assert.ok(table.some(f => state(f, true).state === 'closed'))
})

test('an unlisted shop, an archived shop and a shop of a suspended vendor are hidden with listings live', () => {
  for (const make of [vendorShop, platformShop]) {
    assert.equal(state(make({ listed: false }), true).state, 'hidden')
    assert.equal(state(make({ status: 'ARCHIVED' }), true).state, 'hidden')
    assert.equal(state(make({ vendorStatus: 'SUSPENDED' }), true).state, 'hidden')
    assert.equal(state(make({ vendorStatus: 'PENDING' }), true).state, 'hidden')
    assert.equal(state(make({ vendorStatus: 'REJECTED' }), true).state, 'hidden')
  }
  assert.equal(state(platformShop({ listed: false }), false).state, 'hidden')
})

test('a shop at its limit is closed for the reason limit', () => {
  assert.deepEqual(state(vendorShop({ dailyOrderLimit: 10, ordersToday: 10 }), true), { state: 'closed', reason: 'limit' })
  assert.deepEqual(state(vendorShop({ dailyOrderLimit: 10, ordersToday: 9 }), true), { state: 'open', reason: null })
})

test('a paused vendor shop is closed for the reason paused', () => {
  assert.deepEqual(state(vendorShop({ status: 'PAUSED' }), true), { state: 'closed', reason: 'paused' })
})

test('a paused platform shop stays open', () => {
  assert.deepEqual(state(platformShop({ status: 'PAUSED' }), true), { state: 'open', reason: null })
  assert.deepEqual(state(platformShop({ status: 'PAUSED' }), false), { state: 'open', reason: null })
})

test('a shop both paused and at its limit reports limit', () => {
  assert.deepEqual(state(vendorShop({ status: 'PAUSED', dailyOrderLimit: 10, ordersToday: 12 }), true), { state: 'closed', reason: 'limit' })
})

test('a vendor shop not copied for 4 days is closed for the reason stale', () => {
  const f = vendorShop({ catalogSyncedAt: daysAgo(4) })
  assert.equal(isStale(f, now), true)
  assert.deepEqual(state(f, true), { state: 'closed', reason: 'stale' })
})

test('a vendor shop copied 2 days ago is open', () => {
  const f = vendorShop({ catalogSyncedAt: daysAgo(2) })
  assert.equal(isStale(f, now), false)
  assert.deepEqual(state(f, true), { state: 'open', reason: null })
})

test('a vendor shop never copied is stale', () => {
  const f = vendorShop({ catalogSyncedAt: null })
  assert.equal(isStale(f, now), true)
  assert.deepEqual(state(f, true), { state: 'closed', reason: 'stale' })
})

test('the platform shop is never stale', () => {
  assert.equal(isStale(platformShop(), now), false)
  assert.equal(isStale(platformShop({ catalogSyncedAt: daysAgo(400) }), now), false)
  assert.deepEqual(state(platformShop(), true), { state: 'open', reason: null })
})

test('a paused and stale shop reports paused', () => {
  assert.deepEqual(state(vendorShop({ status: 'PAUSED', catalogSyncedAt: daysAgo(9) }), true), { state: 'closed', reason: 'paused' })
})

// ── What may be ordered ──────────────────────────────────────────────────────

test('a vendor product cannot be ordered even when its shop is open and listings are live, while checkout is not live', () => {
  assert.equal(state(vendorShop(), true).state, 'open')
  assert.equal(orderBlock(vendorShop(), true, now), 'not-open')
  // A closed vendor shop is still "not open for orders yet", not "closed today".
  assert.equal(orderBlock(vendorShop({ status: 'PAUSED' }), true, now), 'not-open')
})

test('a platform product can be ordered when its shop is open and not when it is at its limit with listings live', () => {
  assert.equal(orderBlock(platformShop(), true, now), null)
  assert.equal(orderBlock(platformShop(), false, now), null)
  assert.equal(orderBlock(platformShop({ dailyOrderLimit: 5, ordersToday: 5 }), true, now), 'closed')
  assert.equal(orderBlock(platformShop({ listed: false }), true, now), 'hidden')
})

// ── Public since ─────────────────────────────────────────────────────────────

test('a shop that becomes public is stamped once', () => {
  assert.equal(nextPublicSince(null, 'open', now), now)
  assert.equal(nextPublicSince(null, 'closed', now), now)
  assert.equal(nextPublicSince(null, 'hidden', now), null)
})

test('unlisting and relisting does not restart it', () => {
  const earlier = daysAgo(40)
  assert.equal(nextPublicSince(earlier, 'open', now), earlier)
  assert.equal(nextPublicSince(earlier, 'hidden', now), earlier)
  assert.equal(nextPublicSince(earlier, 'closed', now), earlier)
})

// ── Which orders count ───────────────────────────────────────────────────────

test('a placed, unpaid, unconfirmed order is not counted', () => {
  assert.equal(orderIsReal({ status: 'PENDING', paymentStatus: 'UNPAID' }), false)
  assert.equal(orderIsReal({ status: 'PENDING', paymentStatus: 'FAILED' }), false)
  assert.equal(orderIsReal({ status: 'PENDING', paymentStatus: 'REFUNDED' }), false)
})

test('a paid order is counted', () => {
  assert.equal(orderIsReal({ status: 'PENDING', paymentStatus: 'PAID' }), true)
})

test('a confirmed cash-on-delivery order is counted', () => {
  for (const status of ['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED']) {
    assert.equal(orderIsReal({ status, paymentStatus: 'UNPAID' }), true, status)
  }
})

test('a cancelled order is never counted, paid or not', () => {
  assert.equal(orderIsReal({ status: 'CANCELLED', paymentStatus: 'PAID' }), false)
  assert.equal(orderIsReal({ status: 'CANCELLED', paymentStatus: 'UNPAID' }), false)
  assert.equal(orderIsReal({ status: 'CANCELLED', paymentStatus: 'REFUNDED' }), false)
})

// ── Scope ────────────────────────────────────────────────────────────────────

const backfilled = daysAgo(5)
const house = (factsOver = {}, over = {}) =>
  ({ id: 'house', slug: 'trendwave', catalogBackfilledAt: backfilled, facts: platformShop(factsOver), ...over })
const second = (factsOver = {}) =>
  ({ id: 'bala', slug: 'balapasa', catalogBackfilledAt: null, facts: platformShop(factsOver) })
const seller = (id, factsOver = {}) =>
  ({ id, slug: `shop-${id}`, catalogBackfilledAt: null, facts: vendorShop(factsOver) })

test('a database with products and no vendors is in legacy mode', () => {
  const scope = buildScope([], { live: true, now })
  assert.equal(scope.legacy, true)
  assert.equal(scope.marketplace, false)
  assert.equal(scope.houseShopId, null)
  assert.deepEqual(scope.noShop, { visible: true, listable: true, orderable: true })
  assert.deepEqual([scope.pageShopIds, scope.listShopIds, scope.orderShopIds, scope.platformShopIds], [[], [], [], []])
  assert.deepEqual(scope.closed, {})
  assert.equal(blockFor(scope, null), null)
  assert.equal(blockFor(scope, 'anything'), 'hidden')
})

test('a house shop that is not backfilled is in legacy mode, and its schema defaults do not close it', () => {
  const shops = [house({ listed: false, dailyOrderLimit: 10, ordersToday: 50 }, { catalogBackfilledAt: null })]
  for (const live of [false, true]) {
    const scope = buildScope(shops, { live, now })
    assert.equal(scope.legacy, true)
    assert.equal(scope.marketplace, false)
    assert.equal(scope.houseShopId, 'house')
    assert.deepEqual(scope.pageShopIds, ['house'])
    assert.deepEqual(scope.listShopIds, ['house'])
    assert.deepEqual(scope.orderShopIds, ['house'])
    assert.deepEqual(scope.noShop, { visible: true, listable: true, orderable: true })
    assert.deepEqual(scope.closed, {})
    assert.equal(blockFor(scope, 'house'), null)
    assert.equal(blockFor(scope, null), null)
  }
})

test('in legacy mode every other shop is hidden even with the switch on', () => {
  const shops = [house({}, { catalogBackfilledAt: null }), seller('v1'), second()]
  const scope = buildScope(shops, { live: true, now, forceLive: true, alsoVisible: ['v1'] })
  assert.equal(scope.legacy, true)
  assert.equal(scope.marketplace, false)
  assert.deepEqual(scope.pageShopIds, ['house'])
  assert.deepEqual(scope.listShopIds, ['house'])
  assert.deepEqual(scope.orderShopIds, ['house'])
  assert.deepEqual(scope.platformShopIds.sort(), ['bala', 'house'])
  assert.equal(blockFor(scope, 'v1'), 'hidden')
  assert.equal(blockFor(scope, 'bala'), 'hidden')
  // The same with no house shop at all: the vendors exist, the store is today's.
  const none = buildScope([seller('v1'), second()], { live: true, now })
  assert.equal(none.legacy, true)
  assert.deepEqual(none.pageShopIds, [])
  assert.deepEqual(none.platformShopIds, ['bala'])
  assert.equal(blockFor(none, null), null)
  assert.equal(blockFor(none, 'bala'), 'hidden')
})

test('a shop named trendwave that is not the platform\'s is not the house shop', () => {
  const impostor = { id: 'x', slug: 'trendwave', catalogBackfilledAt: backfilled, facts: vendorShop() }
  const scope = buildScope([impostor], { live: true, now })
  assert.equal(scope.legacy, true)
  assert.equal(scope.houseShopId, null)
  assert.deepEqual(scope.pageShopIds, [])
})

test('a paused house shop is still the house shop', () => {
  const legacy = buildScope([house({ status: 'PAUSED' }, { catalogBackfilledAt: null })], { live: false, now })
  assert.equal(legacy.houseShopId, 'house')
  assert.deepEqual(legacy.orderShopIds, ['house'])
  for (const live of [false, true]) {
    const scope = buildScope([house({ status: 'PAUSED' })], { live, now })
    assert.equal(scope.legacy, false)
    assert.equal(scope.houseShopId, 'house')
    assert.deepEqual(scope.orderShopIds, ['house'])
    assert.deepEqual(scope.noShop, { visible: true, listable: true, orderable: true })
    assert.equal(blockFor(scope, null), null)
  }
})

test('once backfilled, an unlisted house shop hides its products and the products with no shop', () => {
  const scope = buildScope([house({ listed: false })], { live: false, now })
  assert.equal(scope.legacy, false)
  assert.deepEqual(scope.noShop, { visible: false, listable: false, orderable: false })
  assert.deepEqual([scope.pageShopIds, scope.listShopIds, scope.orderShopIds], [[], [], []])
  assert.equal(blockFor(scope, null), 'hidden')
  assert.equal(blockFor(scope, 'house'), 'hidden')
})

test('with listings not live the scope holds the house shop alone', () => {
  const shops = [house({ dailyOrderLimit: 10, ordersToday: 99 }), second({ listed: false }), seller('v1'), seller('v2', { status: 'PAUSED' })]
  const scope = buildScope(shops, { live: false, now })
  assert.equal(scope.legacy, false)
  assert.equal(scope.marketplace, false)
  assert.deepEqual(scope.pageShopIds, ['house'])
  assert.deepEqual(scope.listShopIds, ['house'])
  assert.deepEqual(scope.orderShopIds, ['house'])
  assert.deepEqual(scope.platformShopIds.sort(), ['bala', 'house'])
  assert.deepEqual(scope.noShop, { visible: true, listable: true, orderable: true })
  assert.deepEqual(scope.closed, {})
  assert.deepEqual(Object.keys(scope.facts).sort(), ['bala', 'house', 'v1', 'v2'])
  assert.equal(blockFor(scope, 'v1'), 'hidden')
})

test('with listings live a closed shop is visible, not listable and not orderable', () => {
  const shops = [
    house({ dailyOrderLimit: 10, ordersToday: 10 }),
    seller('v1'), seller('v2', { status: 'PAUSED' }), seller('v3', { catalogSyncedAt: null }), seller('v4', { listed: false }),
  ]
  const scope = buildScope(shops, { live: true, now })
  assert.equal(scope.marketplace, true)
  assert.deepEqual(scope.pageShopIds.sort(), ['house', 'v1', 'v2', 'v3'])
  assert.deepEqual(scope.listShopIds, ['v1'])
  assert.deepEqual(scope.orderShopIds, [])
  assert.deepEqual(scope.closed, { house: 'limit', v2: 'paused', v3: 'stale' })
  assert.deepEqual(scope.noShop, { visible: true, listable: false, orderable: false })
  assert.equal(blockFor(scope, 'house'), 'closed')
  assert.equal(blockFor(scope, null), 'closed')
  assert.equal(blockFor(scope, 'v1'), 'not-open')
  assert.equal(blockFor(scope, 'v2'), 'not-open')
  assert.equal(blockFor(scope, 'v4'), 'hidden')
  assert.equal(blockFor(scope, 'nobody'), 'hidden')
})

test('the scope\'s answer for each shop agrees with orderBlock', () => {
  const shops = [
    house(), second({ dailyOrderLimit: 1, ordersToday: 3 }),
    seller('v1'), seller('v2', { status: 'PAUSED' }), seller('v3', { listed: false }), seller('v4', { vendorStatus: 'SUSPENDED' }),
  ]
  for (const live of [false, true]) {
    const scope = buildScope(shops, { live, now })
    for (const s of shops) assert.equal(blockFor(scope, s.id), orderBlock(s.facts, live, now), `${s.id} live=${live}`)
  }
})

test('forceLive shows a listed vendor shop without the setting, and alsoVisible adds one unlisted shop to the visible list only', () => {
  const shops = [house(), seller('v1'), seller('v2', { listed: false })]
  const scope = buildScope(shops, { live: false, now, forceLive: true, alsoVisible: ['v2'] })
  assert.equal(scope.marketplace, true)
  assert.deepEqual(scope.pageShopIds.sort(), ['house', 'v1', 'v2'])
  assert.deepEqual(scope.listShopIds.sort(), ['house', 'v1'])
  assert.deepEqual(scope.orderShopIds, ['house'])
  assert.equal(scope.closed.v2, undefined)
  // Without either, the same shops give the house shop alone.
  assert.deepEqual(buildScope(shops, { live: false, now }).pageShopIds, ['house'])
})

test('a vendor product opens only while active; a platform product opens active or not', () => {
  const scope = buildScope([house(), seller('v1'), seller('v2', { listed: false })], { live: true, now })
  assert.equal(canOpen(scope, { shopId: 'v1', isActive: true }), true)
  assert.equal(canOpen(scope, { shopId: 'v1', isActive: false }), false)
  assert.equal(canOpen(scope, { shopId: 'v2', isActive: true }), false)
  assert.equal(canOpen(scope, { shopId: 'house', isActive: false }), true)
  assert.equal(canOpen(scope, { shopId: null, isActive: false }), true)
  const hidden = buildScope([house({ listed: false })], { live: true, now })
  assert.equal(canOpen(hidden, { shopId: null, isActive: true }), false)
  assert.equal(canOpen(hidden, { shopId: 'house', isActive: true }), false)
  const legacy = buildScope([], { live: true, now })
  assert.equal(canOpen(legacy, { shopId: null, isActive: false }), true)
  assert.equal(canOpen(legacy, { shopId: 'v1', isActive: true }), false)
})

// ── The admin's patch ────────────────────────────────────────────────────────

const SELLER = { isPlatform: false, name: 'Gadget House', listed: true }
const PLATFORM = { isPlatform: true, name: 'TrendWave', listed: true }
const UNLIST_MESSAGE = 'Your own store will disappear from the site: its products leave every list, their pages stop opening and no order can be placed. Type the shop\'s name to confirm.'
const LIMIT_ERROR = 'The daily limit must be a whole number of 1 or more, or empty for no limit'

test('for a seller\'s shop choosing a tier fills in that tier\'s limit unless one is sent', () => {
  assert.deepEqual(parseShopCatalogPatch({ tier: 'TRUSTED' }, SELLER), { patch: { tier: 'TRUSTED', dailyOrderLimit: 100 } })
  assert.deepEqual(parseShopCatalogPatch({ tier: 'TOP' }, SELLER), { patch: { tier: 'TOP', dailyOrderLimit: null } })
  assert.deepEqual(parseShopCatalogPatch({ tier: 'NEW', dailyOrderLimit: 25 }, SELLER), { patch: { tier: 'NEW', dailyOrderLimit: 25 } })
  assert.deepEqual(parseShopCatalogPatch({ tier: 'NEW', dailyOrderLimit: null }, SELLER), { patch: { tier: 'NEW', dailyOrderLimit: null } })
})

test('changing the platform shop\'s tier leaves its limit alone', () => {
  const r = parseShopCatalogPatch({ tier: 'NEW' }, PLATFORM)
  assert.deepEqual(r, { patch: { tier: 'NEW' } })
  assert.equal('dailyOrderLimit' in r.patch, false)
})

test('unlisting the platform shop needs its name typed', () => {
  assert.deepEqual(parseShopCatalogPatch({ listed: false }, PLATFORM), { confirm: 'unlist', message: UNLIST_MESSAGE })
  assert.deepEqual(parseShopCatalogPatch({ listed: false, confirm: 'TrendWav' }, PLATFORM), { confirm: 'unlist', message: UNLIST_MESSAGE })
  assert.deepEqual(parseShopCatalogPatch({ listed: false, confirm: 42 }, PLATFORM), { confirm: 'unlist', message: UNLIST_MESSAGE })
  assert.deepEqual(parseShopCatalogPatch({ listed: false, confirm: '  trendwave ' }, PLATFORM), { patch: { listed: false } })
  // A platform shop that is already unlisted has nothing left to lose.
  assert.deepEqual(parseShopCatalogPatch({ listed: false }, { ...PLATFORM, listed: false }), { patch: { listed: false } })
})

test('giving the platform shop a limit needs its name typed and the message carries the number', () => {
  const r = parseShopCatalogPatch({ dailyOrderLimit: 40 }, PLATFORM)
  assert.deepEqual(r, {
    confirm: 'limit',
    message: 'With other sellers\' listings live, your own store stops taking orders after 40 orders a day and leaves search and the home page until midnight. While listings are not live the limit is not applied to your own shop. Type the shop\'s name to confirm.',
  })
  assert.equal(parseShopCatalogPatch({ dailyOrderLimit: 40, confirm: 'no' }, PLATFORM).confirm, 'limit')
  assert.deepEqual(parseShopCatalogPatch({ dailyOrderLimit: 40, confirm: 'TRENDWAVE' }, PLATFORM), { patch: { dailyOrderLimit: 40 } })
  assert.deepEqual(parseShopCatalogPatch({ tier: 'NEW', dailyOrderLimit: 40, confirm: 'TrendWave' }, PLATFORM), { patch: { tier: 'NEW', dailyOrderLimit: 40 } })
})

test('clearing the platform shop\'s limit, listing it, and featuring it need no confirmation', () => {
  assert.deepEqual(parseShopCatalogPatch({ dailyOrderLimit: null }, PLATFORM), { patch: { dailyOrderLimit: null } })
  assert.deepEqual(parseShopCatalogPatch({ listed: true }, { ...PLATFORM, listed: false }), { patch: { listed: true } })
  assert.deepEqual(parseShopCatalogPatch({ featured: true }, PLATFORM), { patch: { featured: true } })
  assert.deepEqual(parseShopCatalogPatch({ catalogSync: false }, PLATFORM), { patch: { catalogSync: false } })
})

test('a seller\'s shop is unlisted and limited without confirmation', () => {
  assert.deepEqual(parseShopCatalogPatch({ listed: false }, SELLER), { patch: { listed: false } })
  assert.deepEqual(parseShopCatalogPatch({ dailyOrderLimit: 5 }, SELLER), { patch: { dailyOrderLimit: 5 } })
  assert.deepEqual(parseShopCatalogPatch({ listed: false, dailyOrderLimit: 5, catalogSync: true, featured: false }, SELLER),
    { patch: { listed: false, catalogSync: true, dailyOrderLimit: 5, featured: false } })
})

test('a limit of 0, -1 or 1.5 is refused with the message', () => {
  for (const bad of [0, -1, 1.5, '10', '', NaN, Infinity, true]) {
    assert.deepEqual(parseShopCatalogPatch({ dailyOrderLimit: bad }, SELLER), { error: LIMIT_ERROR }, String(bad))
    // A bad number is refused before any confirmation is asked for.
    assert.deepEqual(parseShopCatalogPatch({ dailyOrderLimit: bad }, PLATFORM), { error: LIMIT_ERROR }, String(bad))
  }
})

test('an unknown tier is refused', () => {
  assert.deepEqual(parseShopCatalogPatch({ tier: 'GOLD' }, SELLER), { error: 'Unknown tier' })
  assert.deepEqual(parseShopCatalogPatch({ tier: 'new' }, SELLER), { error: 'Unknown tier' })
  assert.deepEqual(parseShopCatalogPatch({ tier: null }, SELLER), { error: 'Unknown tier' })
  assert.deepEqual(parseShopCatalogPatch({ tier: 'toString' }, SELLER), { error: 'Unknown tier' })
})

test('a switch that is not true or false is refused', () => {
  for (const key of ['listed', 'catalogSync', 'featured']) {
    for (const bad of ['true', 1, null]) assert.ok('error' in parseShopCatalogPatch({ [key]: bad }, SELLER), `${key}=${bad}`)
  }
})

test('an empty patch is refused', () => {
  assert.deepEqual(parseShopCatalogPatch({}, SELLER), { error: 'Nothing to change' })
  assert.deepEqual(parseShopCatalogPatch({ confirm: 'TrendWave' }, PLATFORM), { error: 'Nothing to change' })
  for (const raw of [null, undefined, 'x', 7, []]) assert.deepEqual(parseShopCatalogPatch(raw, SELLER), { error: 'Nothing to change' })
})

test('keys the admin may not set here are ignored', () => {
  assert.deepEqual(parseShopCatalogPatch({ pricePercent: 20, status: 'ARCHIVED', name: 'x' }, SELLER), { error: 'Nothing to change' })
  assert.deepEqual(
    parseShopCatalogPatch({ featured: true, pricePercent: 20, status: 'ARCHIVED', name: 'x', publicSince: null, catalogBackfilledAt: null }, SELLER),
    { patch: { featured: true } },
  )
})

// ── What the state route says about a shop ───────────────────────────────────

test('a hidden shop has no public state; an open platform shop takes orders', () => {
  const scope = buildScope([house(), seller('v1'), seller('v2', { listed: false })], { live: true, now })
  assert.equal(shopTaking(scope, 'v2'), null)
  assert.equal(shopTaking(scope, 'nobody'), null)
  assert.deepEqual(shopTaking(scope, 'house'), { takingOrders: true, reason: null })
})

test('an open shop of an outside seller is not taking orders for the reason not-open while checkout is not live', () => {
  const scope = buildScope([house(), seller('v1')], { live: true, now })
  assert.deepEqual(shopTaking(scope, 'v1'), { takingOrders: false, reason: 'not-open' })
})

test('a closed shop reports why it is closed, a seller\'s shop included', () => {
  const shops = [
    house({ dailyOrderLimit: 10, ordersToday: 10 }),
    seller('v1', { dailyOrderLimit: 2, ordersToday: 2 }), seller('v2', { status: 'PAUSED' }), seller('v3', { catalogSyncedAt: null }),
  ]
  const scope = buildScope(shops, { live: true, now })
  assert.deepEqual(shopTaking(scope, 'house'), { takingOrders: false, reason: 'limit' })
  assert.deepEqual(shopTaking(scope, 'v1'), { takingOrders: false, reason: 'limit' })
  assert.deepEqual(shopTaking(scope, 'v2'), { takingOrders: false, reason: 'paused' })
  assert.deepEqual(shopTaking(scope, 'v3'), { takingOrders: false, reason: 'stale' })
})

test('with listings not live the house shop takes orders and every other shop has no state', () => {
  const shops = [house({ dailyOrderLimit: 10, ordersToday: 99 }), seller('v1')]
  for (const scope of [buildScope(shops, { live: false, now }), buildScope([house({}, { catalogBackfilledAt: null }), seller('v1')], { live: true, now })]) {
    assert.deepEqual(shopTaking(scope, 'house'), { takingOrders: true, reason: null })
    assert.equal(shopTaking(scope, 'v1'), null)
  }
})

test('a shop shown only to the admin preview is not taking orders', () => {
  const scope = buildScope([house(), seller('v2', { listed: false })], { live: false, now, forceLive: true, alsoVisible: ['v2'] })
  assert.deepEqual(shopTaking(scope, 'v2'), { takingOrders: false, reason: 'not-open' })
})

test('the answer about taking orders agrees with the order gate', () => {
  const shops = [house(), second({ dailyOrderLimit: 1, ordersToday: 3 }), seller('v1'), seller('v2', { status: 'PAUSED' }), seller('v3', { listed: false })]
  for (const live of [false, true]) {
    const scope = buildScope(shops, { live, now })
    for (const s of shops) {
      const taking = shopTaking(scope, s.id)
      assert.equal(taking === null, blockFor(scope, s.id) === 'hidden', `${s.id} live=${live}`)
      if (taking) assert.equal(taking.takingOrders, blockFor(scope, s.id) === null, `${s.id} live=${live}`)
    }
  }
})

// ── The blacklist ────────────────────────────────────────────────────────────

test('a banned shop is hidden before every other rule', () => {
  for (const live of [false, true]) {
    assert.deepEqual(state(vendorShop({ banned: true }), live), { state: 'hidden', reason: null })
    // The route refuses to ban a platform shop; the rule itself does not care.
    assert.deepEqual(state(platformShop({ banned: true }), live), { state: 'hidden', reason: null })
    assert.equal(orderBlock(platformShop({ banned: true }), live, now), 'hidden')
  }
  // Banned beats a closed reason: at its limit, paused and stale, it is still hidden, not closed.
  assert.deepEqual(state(vendorShop({ banned: true, dailyOrderLimit: 1, ordersToday: 5, status: 'PAUSED', catalogSyncedAt: null }), true), { state: 'hidden', reason: null })
  // banned: false and no key at all are the same as today.
  assert.deepEqual(state(vendorShop({ banned: false }), true), state(vendorShop(), true))
  assert.deepEqual(state(platformShop({ banned: false }), false), { state: 'open', reason: null })
})

test('a banned shop is in no scope list and the preview cannot open it', () => {
  const shops = [house(), seller('v1', { banned: true }), seller('v2', { banned: true, listed: false }), seller('v3')]
  for (const live of [false, true]) {
    const scope = buildScope(shops, { live, now, forceLive: true, alsoVisible: ['v1', 'v2', 'v3'] })
    assert.deepEqual(scope.pageShopIds.sort(), ['house', 'v3'])
    assert.deepEqual(scope.listShopIds.sort(), ['house', 'v3'])
    assert.equal(blockFor(scope, 'v1'), 'hidden')
    assert.equal(shopTaking(scope, 'v1'), null)
    assert.equal(canOpen(scope, { shopId: 'v1', isActive: true, blockedAt: null }), false)
    assert.equal(canOpen(scope, { shopId: 'v2', isActive: true, blockedAt: null }), false)
  }
  // A banned second platform shop drops out too, and stays the platform's for staff tools.
  const scope = buildScope([house(), second({ banned: true })], { live: true, now })
  assert.deepEqual(scope.pageShopIds, ['house'])
  assert.deepEqual(scope.platformShopIds, ['house', 'bala'])
})

test('a blocked product does not open, a house product included', () => {
  const blockedAt = new Date()
  const scope = buildScope([house(), seller('v1')], { live: true, now })
  assert.equal(canOpen(scope, { shopId: 'house', isActive: true, blockedAt }), false)
  assert.equal(canOpen(scope, { shopId: null, isActive: true, blockedAt }), false)
  assert.equal(canOpen(scope, { shopId: 'v1', isActive: true, blockedAt }), false)
  const legacy = buildScope([], { live: true, now })
  assert.equal(canOpen(legacy, { shopId: null, isActive: true, blockedAt }), false)
})

test('a product waiting for review does not open, a house product included', () => {
  const scope = buildScope([house(), seller('v1')], { live: true, now })
  const legacy = buildScope([], { live: true, now })
  for (const reviewState of ['PENDING', 'REJECTED']) {
    assert.equal(canOpen(scope, { shopId: 'v1', isActive: true, blockedAt: null, reviewState }), false, `v1 ${reviewState}`)
    assert.equal(canOpen(scope, { shopId: 'house', isActive: true, blockedAt: null, reviewState }), false, `house ${reviewState}`)
    assert.equal(canOpen(scope, { shopId: null, isActive: true, blockedAt: null, reviewState }), false, `no shop ${reviewState}`)
    assert.equal(canOpen(legacy, { shopId: null, isActive: true, blockedAt: null, reviewState }), false, `legacy ${reviewState}`)
  }
  // Approved, or never needed review: the same answer as a row without the key.
  assert.equal(canOpen(scope, { shopId: 'v1', isActive: true, blockedAt: null, reviewState: null }), true)
  assert.equal(canOpen(scope, { shopId: 'v1', isActive: true, blockedAt: null }), true)
})

test('a product with no blockedAt key opens exactly as before', () => {
  const scope = buildScope([house(), seller('v1'), seller('v2', { listed: false })], { live: true, now })
  const hidden = buildScope([house({ listed: false })], { live: true, now })
  const legacy = buildScope([], { live: true, now })
  const rows = [
    [scope, 'v1', true, true], [scope, 'v1', false, false], [scope, 'v2', true, false],
    [scope, 'house', false, true], [scope, null, false, true],
    [hidden, null, true, false], [hidden, 'house', true, false],
    [legacy, null, false, true], [legacy, 'v1', true, false],
  ]
  for (const [s, shopId, isActive, expected] of rows) {
    assert.equal(canOpen(s, { shopId, isActive, blockedAt: null }), expected, `${shopId} ${isActive}`)
    assert.equal(canOpen(s, { shopId, isActive }), expected, `${shopId} ${isActive} without the key`)
  }
})

// ── The second switch (piece 4) ──────────────────────────────────────────────
// Every case below is an added one, taken only while checkout is live.

const NEW_FACTS = [
  {}, { selling: true }, { selling: true, creditShort: true }, { selling: true, backlogFull: true },
  { selling: false, creditShort: true, backlogFull: true }, { selling: true, creditShort: true, backlogFull: true },
]
const selling = (id, factsOver = {}) => seller(id, { selling: true, ...factsOver })

test('with checkout off every answer of shopState, orderBlock and blockFor is what it was', () => {
  const table = []
  for (const make of [vendorShop, platformShop]) {
    for (const status of ['ACTIVE', 'PAUSED', 'ARCHIVED']) {
      for (const listed of [true, false]) {
        for (const limit of [[null, 0], [10, 10], [1, 0]]) {
          for (const catalogSyncedAt of [null, daysAgo(10), daysAgo(1.6), daysAgo(1 / 24)]) {
            table.push(make({ status, listed, dailyOrderLimit: limit[0], ordersToday: limit[1], catalogSyncedAt }))
          }
        }
      }
    }
  }
  for (const f of table) {
    for (const live of [false, true]) {
      const before = { state: shopState(f, live, now), block: orderBlock(f, live, now) }
      for (const extra of NEW_FACTS) {
        const g = { ...f, ...extra }
        for (const checkout of [undefined, false]) {
          assert.deepEqual(shopState(g, live, now, checkout), before.state, JSON.stringify({ g, live }))
          assert.equal(orderBlock(g, live, now, checkout), before.block, JSON.stringify({ g, live }))
        }
      }
    }
  }
  const shops = [house(), second({ dailyOrderLimit: 1, ordersToday: 3 }), seller('v1'), seller('v2', { status: 'PAUSED' }), seller('v3', { catalogSyncedAt: daysAgo(1.6) })]
  for (const live of [false, true]) {
    const plain = buildScope(shops, { live, now })
    for (const extra of NEW_FACTS) {
      const withFacts = shops.map(s => ({ ...s, facts: { ...s.facts, ...(s.facts.isPlatform ? {} : extra) } }))
      for (const checkout of [undefined, false]) {
        const scope = buildScope(withFacts, { live, now, checkout })
        for (const s of shops) {
          assert.equal(blockFor(scope, s.id), blockFor(plain, s.id), `${s.id} live=${live}`)
          assert.deepEqual(shopTaking(scope, s.id), shopTaking(plain, s.id), `${s.id} live=${live}`)
        }
        assert.deepEqual([scope.pageShopIds, scope.listShopIds, scope.orderShopIds, scope.closed], [plain.pageShopIds, plain.listShopIds, plain.orderShopIds, plain.closed])
        assert.equal(scope.checkout, false)
        assert.deepEqual([scope.sellingShopIds, scope.vendorOrderShopIds], [[], []])
      }
    }
  }
})

test('a selling shop with credit is open and may be ordered from when checkout is live', () => {
  const f = vendorShop({ selling: true, creditShort: false, backlogFull: false })
  assert.deepEqual(shopState(f, true, now, true), { state: 'open', reason: null })
  assert.equal(orderBlock(f, true, now, true), null)
  const scope = buildScope([house(), selling('v1')], { live: true, now, checkout: true })
  assert.equal(scope.checkout, true)
  assert.deepEqual(scope.sellingShopIds, ['v1'])
  assert.deepEqual(scope.vendorOrderShopIds, ['v1'])
  assert.equal(blockFor(scope, 'v1'), null)
  assert.deepEqual(shopTaking(scope, 'v1'), { takingOrders: true, reason: null })
})

test('a seller shop that has not started selling stays not-open when checkout is live', () => {
  for (const f of [vendorShop(), vendorShop({ selling: false })]) {
    assert.deepEqual(shopState(f, true, now, true), { state: 'open', reason: null })
    assert.equal(orderBlock(f, true, now, true), 'not-open')
  }
  // Not selling, short of credit: still not-open, never busy.
  assert.deepEqual(shopState(vendorShop({ creditShort: true }), true, now, true), { state: 'open', reason: null })
  const scope = buildScope([house(), seller('v1'), seller('v2', { creditShort: true })], { live: true, now, checkout: true })
  assert.deepEqual(scope.sellingShopIds, [])
  assert.equal(blockFor(scope, 'v1'), 'not-open')
  assert.deepEqual(shopTaking(scope, 'v2'), { takingOrders: false, reason: 'not-open' })
})

test('a selling shop short of credit is closed as busy', () => {
  const f = vendorShop({ selling: true, creditShort: true })
  assert.deepEqual(shopState(f, true, now, true), { state: 'closed', reason: 'busy' })
  assert.equal(orderBlock(f, true, now, true), 'closed')
  const scope = buildScope([house(), selling('v1', { creditShort: true })], { live: true, now, checkout: true })
  assert.deepEqual(scope.sellingShopIds, ['v1'])
  assert.deepEqual(scope.vendorOrderShopIds, [])
  assert.deepEqual(scope.listShopIds, ['house'])
  assert.deepEqual(scope.closed, { v1: 'busy' })
  assert.equal(blockFor(scope, 'v1'), 'closed')
  assert.deepEqual(shopTaking(scope, 'v1'), { takingOrders: false, reason: 'busy' })
})

test('a selling shop with a full backlog is closed as busy', () => {
  assert.deepEqual(shopState(vendorShop({ selling: true, backlogFull: true }), true, now, true), { state: 'closed', reason: 'busy' })
  assert.equal(orderBlock(vendorShop({ selling: true, backlogFull: true }), true, now, true), 'closed')
})

test('a shop at its limit and short of credit reports limit', () => {
  const f = vendorShop({ selling: true, creditShort: true, backlogFull: true, dailyOrderLimit: 10, ordersToday: 10 })
  assert.deepEqual(shopState(f, true, now, true), { state: 'closed', reason: 'limit' })
  // The order of reasons is limit, paused, stale, busy.
  assert.deepEqual(shopState({ ...f, dailyOrderLimit: null }, true, now, true), { state: 'closed', reason: 'busy' })
  assert.deepEqual(shopState({ ...f, dailyOrderLimit: null, status: 'PAUSED' }, true, now, true), { state: 'closed', reason: 'paused' })
  assert.deepEqual(shopState({ ...f, dailyOrderLimit: null, catalogSyncedAt: daysAgo(2) }, true, now, true), { state: 'closed', reason: 'stale' })
})

test('the platform shop is never busy', () => {
  for (const over of [{ selling: true, creditShort: true }, { selling: true, backlogFull: true }, { creditShort: true, backlogFull: true }]) {
    assert.deepEqual(shopState(platformShop(over), true, now, true), { state: 'open', reason: null })
    assert.equal(orderBlock(platformShop(over), true, now, true), null)
  }
  const scope = buildScope([house({ selling: true, creditShort: true })], { live: true, now, checkout: true })
  assert.deepEqual(scope.orderShopIds, ['house'])
  assert.deepEqual(scope.sellingShopIds, [])
  assert.equal(blockFor(scope, 'house'), null)
  assert.equal(blockFor(scope, null), null)
})

test('checkout live without listings live changes nothing', () => {
  const shops = [house(), selling('v1'), selling('v2', { creditShort: true })]
  const off = buildScope(shops, { live: false, now })
  const on = buildScope(shops, { live: false, now, checkout: true })
  assert.equal(on.checkout, false)
  assert.deepEqual(on, off)
  assert.deepEqual([on.sellingShopIds, on.vendorOrderShopIds], [[], []])
  for (const s of shops) {
    assert.deepEqual(shopState(s.facts, false, now, true), shopState(s.facts, false, now))
    assert.equal(orderBlock(s.facts, false, now, true), orderBlock(s.facts, false, now))
  }
})

test('legacy mode ignores the checkout switch', () => {
  const shops = [house({}, { catalogBackfilledAt: null }), selling('v1')]
  const scope = buildScope(shops, { live: true, now, checkout: true, forceLive: true })
  assert.equal(scope.legacy, true)
  assert.equal(scope.checkout, false)
  assert.deepEqual([scope.sellingShopIds, scope.vendorOrderShopIds], [[], []])
  assert.equal(blockFor(scope, 'v1'), 'hidden')
  const none = buildScope([selling('v1')], { live: true, now, checkout: true })
  assert.equal(none.checkout, false)
  assert.deepEqual(none.sellingShopIds, [])
})

test('orderShopIds holds platform shops only, whatever the switches', () => {
  const shops = [house(), second(), selling('v1'), selling('v2', { creditShort: true }), seller('v3')]
  for (const live of [false, true]) {
    for (const checkout of [undefined, false, true]) {
      const scope = buildScope(shops, { live, now, checkout })
      for (const id of scope.orderShopIds) assert.ok(scope.platformShopIds.includes(id), `${id} live=${live} checkout=${checkout}`)
    }
  }
  assert.deepEqual(buildScope(shops, { live: true, now, checkout: true }).orderShopIds.sort(), ['bala', 'house'])
})

test('a preview shop is in neither selling list', () => {
  const shops = [house(), selling('v1'), selling('v2', { listed: false })]
  const scope = buildScope(shops, { live: true, now, checkout: true, forceLive: true, alsoVisible: ['v2'] })
  assert.ok(scope.pageShopIds.includes('v2'))
  assert.deepEqual(scope.sellingShopIds, ['v1'])
  assert.deepEqual(scope.vendorOrderShopIds, ['v1'])
  assert.equal(blockFor(scope, 'v2'), 'not-open')
  assert.deepEqual(shopTaking(scope, 'v2'), { takingOrders: false, reason: 'not-open' })
})

test("the scope's answer for each shop agrees with orderBlock, with checkout on", () => {
  const shops = [
    house(), second({ dailyOrderLimit: 1, ordersToday: 3 }), { ...second({ selling: true, creditShort: true }), id: 'h2', slug: 'h2' },
    seller('v1'), selling('v2'), selling('v3', { creditShort: true }), selling('v4', { backlogFull: true }),
    selling('v5', { status: 'PAUSED' }), selling('v6', { catalogSyncedAt: daysAgo(2) }), selling('v7', { listed: false }),
    selling('v8', { dailyOrderLimit: 2, ordersToday: 2 }), selling('v9', { banned: true }), seller('v10', { creditShort: true }),
  ]
  for (const live of [false, true]) {
    const scope = buildScope(shops, { live, now, checkout: true })
    for (const s of shops) {
      assert.equal(blockFor(scope, s.id), orderBlock(s.facts, live, now, live), `${s.id} live=${live}`)
      const taking = shopTaking(scope, s.id)
      assert.equal(taking === null, blockFor(scope, s.id) === 'hidden', `${s.id} live=${live}`)
      if (taking) assert.equal(taking.takingOrders, blockFor(scope, s.id) === null, `${s.id} live=${live}`)
    }
  }
})

test('whySelling names credit before backlog', () => {
  assert.equal(whySelling(vendorShop({ selling: true, creditShort: true, backlogFull: true })), 'credit')
  assert.equal(whySelling(vendorShop({ selling: true, creditShort: true })), 'credit')
  assert.equal(whySelling(vendorShop({ selling: true, backlogFull: true })), 'backlog')
  assert.equal(whySelling(vendorShop({ selling: true })), null)
  assert.equal(whySelling(vendorShop()), null)
})

test('a selling shop copied 37 hours ago is stale when checkout is live and not when it is off', () => {
  assert.equal(SELLING_STALE_HOURS, 36)
  const f = vendorShop({ selling: true, catalogSyncedAt: new Date(now.getTime() - 37 * 3_600_000) })
  assert.deepEqual(shopState(f, true, now, true), { state: 'closed', reason: 'stale' })
  assert.equal(orderBlock(f, true, now, true), 'closed')
  assert.deepEqual(shopState(f, true, now, false), { state: 'open', reason: null })
  assert.deepEqual(shopState(f, true, now), { state: 'open', reason: null })
  // 35 hours is fresh either way.
  const fresh = { ...f, catalogSyncedAt: new Date(now.getTime() - 35 * 3_600_000) }
  assert.deepEqual(shopState(fresh, true, now, true), { state: 'open', reason: null })
})

test("a seller shop that is not selling keeps piece 3's three days", () => {
  const f = vendorShop({ catalogSyncedAt: daysAgo(2) })
  assert.deepEqual(shopState(f, true, now, true), { state: 'open', reason: null })
  assert.deepEqual(shopState({ ...f, catalogSyncedAt: daysAgo(4) }, true, now, true), { state: 'closed', reason: 'stale' })
})

test('a platform shop with no credit facts is never short', () => {
  assert.deepEqual(shopState(platformShop(), true, now, true), { state: 'open', reason: null })
  assert.equal(orderBlock(platformShop(), true, now, true), null)
  assert.equal(whySelling(platformShop()), null)
  // And never stale by the 36 hours: it is not a selling shop.
  assert.deepEqual(shopState(platformShop({ selling: true, catalogSyncedAt: daysAgo(10) }), true, now, true), { state: 'open', reason: null })
})

test('the second switch has its exact name', () => {
  assert.equal(CHECKOUT_KEY, 'VENDOR_CHECKOUT_LIVE')
})

// ── Piece 4: a hand change pins the shop (Task 14) ──────────────────────────

const { withTierPin } = shopStateModule

test('a hand change of tier or limit pins the shop', () => {
  for (const sent of [{ tier: 'TRUSTED' }, { dailyOrderLimit: 5 }, { dailyOrderLimit: null }, { tier: 'NEW', dailyOrderLimit: 25, featured: true }]) {
    const r = parseShopCatalogPatch(sent, SELLER)
    assert.equal(withTierPin(r.patch).tierPinned, true, JSON.stringify(sent))
    // What was sent is kept as it was.
    assert.deepEqual({ ...withTierPin(r.patch), tierPinned: undefined }, { ...r.patch, tierPinned: undefined })
  }
  const platform = parseShopCatalogPatch({ dailyOrderLimit: 40, confirm: 'TrendWave' }, PLATFORM)
  assert.equal(withTierPin(platform.patch).tierPinned, true)
})

test('a patch of featured alone does not pin', () => {
  for (const sent of [{ featured: true }, { listed: false }, { catalogSync: true }]) {
    const r = parseShopCatalogPatch(sent, SELLER)
    assert.deepEqual(withTierPin(r.patch), r.patch, JSON.stringify(sent))
    assert.equal('tierPinned' in withTierPin(r.patch), false)
  }
})

test('with a stale stamp the scope is what it is with checkout off', async () => {
  // scope.ts passes checkout: setting === 'true' && tickFresh(stamp, now, TICK_FRESH_MINUTES).
  const { tickFresh, TICK_FRESH_MINUTES } = await import('../vendor-orders/tick-rules.ts')
  const shops = [house(), selling('v1'), selling('v2', { creditShort: true }), seller('v3')]
  const off = buildScope(shops, { live: true, now, checkout: false })
  const fresh = new Date(now.getTime() - 10 * 60_000).toISOString()
  const stale = new Date(now.getTime() - 61 * 60_000).toISOString()
  for (const stamp of [stale, undefined, null, '', 'nonsense']) {
    const checkout = 'true' === 'true' && tickFresh(stamp, now, TICK_FRESH_MINUTES)
    assert.equal(checkout, false, String(stamp))
    assert.deepEqual(buildScope(shops, { live: true, now, checkout }), off, String(stamp))
  }
  const on = buildScope(shops, { live: true, now, checkout: tickFresh(fresh, now, TICK_FRESH_MINUTES) })
  assert.equal(on.checkout, true)
  assert.deepEqual(on.vendorOrderShopIds, ['v1'])
})

// ── Shop modes: holiday and maintenance ──────────────────────────────────────
// `now` is 2026-11-29 11:45 in Nepal. A holiday from the 25th to 5 December is running.

const onHoliday = { holidayStart: '2026-11-25', holidayEnd: '2026-12-05' }
const adminHold = { maintenanceBy: 'ADMIN', maintenanceSince: daysAgo(2), maintenanceUntil: null }
const ownMaintenance = { maintenanceBy: 'VENDOR', maintenanceSince: daysAgo(0.1), maintenanceUntil: new Date(now.getTime() + 3_600_000) }

test('a shop on holiday is closed with reason holiday', () => {
  assert.deepEqual(state(vendorShop(onHoliday), true), { state: 'closed', reason: 'holiday' })
  assert.deepEqual(state(platformShop(onHoliday), true), { state: 'closed', reason: 'holiday' })
  // One that has ended, or has not begun, is not.
  assert.deepEqual(state(vendorShop({ holidayStart: '2026-11-20', holidayEnd: '2026-11-28' }), true), { state: 'open', reason: null })
  assert.deepEqual(state(vendorShop({ holidayStart: '2026-11-30', holidayEnd: '2026-12-05' }), true), { state: 'open', reason: null })
  // A hidden shop stays hidden.
  assert.deepEqual(state(vendorShop({ ...onHoliday, listed: false }), true), { state: 'hidden', reason: null })
})

test('a shop on holiday and at its limit reports holiday', () => {
  assert.deepEqual(state(vendorShop({ ...onHoliday, dailyOrderLimit: 10, ordersToday: 10 }), true), { state: 'closed', reason: 'holiday' })
  assert.deepEqual(state(vendorShop({ ...onHoliday, status: 'PAUSED', catalogSyncedAt: null }), true), { state: 'closed', reason: 'holiday' })
  assert.deepEqual(shopState(vendorShop({ ...onHoliday, selling: true, creditShort: true }), true, now, true), { state: 'closed', reason: 'holiday' })
})

test('an admin hold wins over a holiday', () => {
  const scope = buildScope([house(), seller('v1', { ...onHoliday, ...adminHold })], { live: true, now })
  assert.deepEqual(scope.closed, { v1: 'maintenance' })
  assert.deepEqual(scope.held, { v1: true })
  assert.deepEqual(scope.closedUntil, {})
  assert.deepEqual(shopTaking(scope, 'v1'), { takingOrders: false, reason: 'maintenance', until: null, held: true })
})

test('a vendor maintenance during a holiday still reports holiday with its date', () => {
  const scope = buildScope([house(), seller('v1', { ...onHoliday, ...ownMaintenance })], { live: true, now })
  assert.deepEqual(scope.closed, { v1: 'holiday' })
  assert.deepEqual(scope.closedUntil, { v1: '2026-12-06' })
  assert.deepEqual(scope.held, {})
})

test('an admin hold closes a platform shop while listings are live', () => {
  assert.deepEqual(state(platformShop(adminHold), true), { state: 'closed', reason: 'maintenance' })
  const scope = buildScope([house(adminHold)], { live: true, now })
  assert.deepEqual(scope.closed, { house: 'maintenance' })
  assert.equal(blockFor(scope, 'house'), 'closed')
  assert.equal(blockFor(scope, null), 'closed')
})

test('an admin hold is marked held in the scope, a vendor maintenance is not', () => {
  const scope = buildScope([house(), seller('v1', adminHold), seller('v2', ownMaintenance)], { live: true, now })
  assert.deepEqual(scope.closed, { v1: 'maintenance', v2: 'maintenance' })
  assert.deepEqual(scope.held, { v1: true })
  assert.deepEqual(shopTaking(scope, 'v2'), { takingOrders: false, reason: 'maintenance', until: null, held: false })
  // A vendor maintenance that has run out closes nothing.
  const over = buildScope([house(), seller('v2', { ...ownMaintenance, maintenanceUntil: daysAgo(0.01) })], { live: true, now })
  assert.deepEqual(over.closed, {})
})

test('no shop mode reaches the house shop while listings are not live', () => {
  for (const mode of [onHoliday, adminHold, ownMaintenance, { ...onHoliday, ...adminHold }]) {
    assert.deepEqual(state(platformShop(mode), false), { state: 'open', reason: null })
    const scope = buildScope([house(mode)], { live: false, now })
    assert.deepEqual(scope.closed, {})
    assert.deepEqual([scope.closedUntil, scope.held, scope.beforeHoliday], [{}, {}, {}])
    assert.deepEqual(scope.noShop, { visible: true, listable: true, orderable: true })
    assert.deepEqual(shopTaking(scope, 'house'), { takingOrders: true, reason: null })
  }
})

test('a holiday shop stays on the page list and leaves the browsing list', () => {
  const scope = buildScope([house(), seller('v1', onHoliday), seller('v2')], { live: true, now })
  assert.deepEqual(scope.pageShopIds.sort(), ['house', 'v1', 'v2'])
  assert.deepEqual(scope.listShopIds.sort(), ['house', 'v2'])
  // A selling shop on holiday is still a selling shop, and takes no order.
  const selling1 = buildScope([house(), selling('v1', onHoliday)], { live: true, now, checkout: true })
  assert.deepEqual(selling1.sellingShopIds, ['v1'])
  assert.deepEqual(selling1.vendorOrderShopIds, [])
  assert.equal(blockFor(selling1, 'v1'), 'closed')
})

test("closedUntil is the day after the holiday's last day, and absent for maintenance", () => {
  const scope = buildScope([house(), seller('v1', onHoliday), seller('v2', ownMaintenance), seller('v3', { dailyOrderLimit: 1, ordersToday: 1 })], { live: true, now })
  assert.deepEqual(scope.closedUntil, { v1: '2026-12-06' })
  assert.deepEqual(scope.closed, { v1: 'holiday', v2: 'maintenance', v3: 'limit' })
})

test('a holiday house shop closes products with no shop', () => {
  const scope = buildScope([house(onHoliday), seller('v1')], { live: true, now })
  assert.deepEqual(scope.noShop, { visible: true, listable: false, orderable: false })
  assert.equal(blockFor(scope, null), 'closed')
  assert.deepEqual(scope.closedUntil, { house: '2026-12-06' })
  assert.deepEqual(scope.listShopIds, ['v1'])
})

test('legacy mode ignores every shop mode', () => {
  const scope = buildScope([house({ ...onHoliday, ...adminHold }, { catalogBackfilledAt: null })], { live: true, now })
  assert.equal(scope.legacy, true)
  assert.deepEqual([scope.closed, scope.closedUntil, scope.held, scope.beforeHoliday], [{}, {}, {}, {}])
  assert.deepEqual(scope.orderShopIds, ['house'])
  assert.equal(blockFor(scope, null), null)
})

test('shopTaking gives until for a holiday', () => {
  const scope = buildScope([house(), seller('v1', onHoliday)], { live: true, now })
  assert.deepEqual(shopTaking(scope, 'v1'), { takingOrders: false, reason: 'holiday', until: '2026-12-06', held: false })
})

test('a selling shop past its order cutoff is closed before its holiday, and says so', () => {
  const upcoming = { holidayStart: '2026-12-03', holidayEnd: '2026-12-10', holidayCutoff: daysAgo(0.5) }
  const scope = buildScope([house(), selling('v1', upcoming), selling('v2', { ...upcoming, holidayCutoff: new Date(now.getTime() + 3_600_000) })], { live: true, now, checkout: true })
  assert.deepEqual(scope.closed, { v1: 'holiday' })
  assert.deepEqual(scope.beforeHoliday, { v1: true })
  assert.deepEqual(scope.closedUntil, { v1: '2026-12-11' })
  assert.deepEqual(shopTaking(scope, 'v1'), { takingOrders: false, reason: 'holiday', until: '2026-12-11', held: false, beforeHoliday: true })
  assert.equal(blockFor(scope, 'v1'), 'closed')
  assert.equal(blockFor(scope, 'v2'), null)
})

test('with no mode fact every answer is what it was, whatever the other facts are', () => {
  const noMode = { holidayStart: null, holidayEnd: null, holidayCutoff: null, maintenanceSince: null, maintenanceUntil: null, maintenanceBy: null }
  for (const make of [vendorShop, platformShop]) {
    for (const status of ['ACTIVE', 'PAUSED', 'ARCHIVED']) {
      for (const limit of [[null, 0], [10, 10]]) {
        for (const catalogSyncedAt of [null, daysAgo(10), daysAgo(1 / 24)]) {
          const f = make({ status, dailyOrderLimit: limit[0], ordersToday: limit[1], catalogSyncedAt })
          for (const live of [false, true]) {
            for (const checkout of [undefined, true]) {
              assert.deepEqual(shopState({ ...f, ...noMode }, live, now, checkout), shopState(f, live, now, checkout))
              assert.equal(orderBlock({ ...f, ...noMode }, live, now, checkout), orderBlock(f, live, now, checkout))
            }
          }
        }
      }
    }
  }
})
