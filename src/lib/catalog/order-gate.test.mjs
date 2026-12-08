import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildScope, blockFor,
  ITEM_UNAVAILABLE, ORDERING_NOT_OPEN, SELLER_PRODUCT_READ_ONLY, SELLER_PRODUCT_NOT_SOLD_HERE, NOT_HOUSE_DARAZ,
  isPlatformProduct, isHouseProduct, orderRefusal, cartFlagBlock, cartNotice, sellerProductPatch, orderingFor,
} from './shop-state.ts'

// The order gate: what a block means in words, to the order route, to cart-flags, to the web
// cart, and to the staff doors. The scope itself is tested in shop-state.test.mjs.

const now = new Date('2026-11-29T06:00:00Z')
const facts = (over = {}) => ({
  status: 'ACTIVE', listed: true, vendorStatus: 'ACTIVE', isPlatform: false,
  dailyOrderLimit: null, ordersToday: 0, catalogSyncedAt: new Date(now.getTime() - 3_600_000), ...over,
})
const house = (over = {}) => ({ id: 'house', slug: 'trendwave', catalogBackfilledAt: now, facts: facts({ isPlatform: true, ...over }) })
const second = () => ({ id: 'bala', slug: 'balapasa', catalogBackfilledAt: null, facts: facts({ isPlatform: true }) })
const seller = () => ({ id: 'v1', slug: 'seller', catalogBackfilledAt: null, facts: facts() })
const scopeOf = (shops, live) => buildScope(shops, { live, now })

test('the exact sentences other code and the apps depend on', () => {
  assert.equal(ITEM_UNAVAILABLE, 'An item in your cart is no longer available. Please remove it and try again.')
  assert.equal(ORDERING_NOT_OPEN, 'Ordering from this shop has not opened yet.')
  assert.equal(SELLER_PRODUCT_READ_ONLY, "This product is copied from the seller's Daraz shop and cannot be edited here")
  assert.equal(SELLER_PRODUCT_NOT_SOLD_HERE, "That product belongs to a seller's shop and cannot be sold from here")
  assert.equal(NOT_HOUSE_DARAZ, "Only products of the website's own Daraz shop can be updated on Daraz")
})

test('an order naming a hidden product or a seller product is refused with today\'s message', () => {
  assert.equal(orderRefusal('hidden', 'Gadget House'), ITEM_UNAVAILABLE)
  assert.equal(orderRefusal('not-open', 'Gadget House'), ITEM_UNAVAILABLE)
})

test('an order naming a product of a closed shop is refused with the shop\'s name', () => {
  assert.equal(orderRefusal('closed', 'TrendWave'), 'TrendWave is not taking orders right now. Please remove its items and try again.')
  assert.equal(orderRefusal('closed', null), 'This shop is not taking orders right now. Please remove its items and try again.')
  assert.equal(orderRefusal('closed', '  '), 'This shop is not taking orders right now. Please remove its items and try again.')
})

test('a product with no block is not refused', () => {
  assert.equal(orderRefusal(null, 'TrendWave'), null)
})

test('cart-flags gives a reason and the shop name for a closed shop and a seller shop, and nothing for a hidden one', () => {
  assert.deepEqual(cartFlagBlock('closed', 'TrendWave'), { reason: 'closed', shopName: 'TrendWave' })
  assert.deepEqual(cartFlagBlock('not-open', 'Gadget House'), { reason: 'not-open', shopName: 'Gadget House' })
  assert.deepEqual(cartFlagBlock('not-open', null), { reason: 'not-open', shopName: '' })
  assert.equal(cartFlagBlock('hidden', 'Gadget House'), null)
  assert.equal(cartFlagBlock(null, 'TrendWave'), null)
})

test('the cart says why for a closed shop and a shop not open for ordering', () => {
  assert.equal(
    cartNotice({ reason: 'closed', shopName: 'TrendWave' }),
    'TrendWave is not taking orders today. Keep it in your cart for tomorrow, or remove it to check out the rest.',
  )
  assert.equal(
    cartNotice({ reason: 'closed' }),
    'This shop is not taking orders today. Keep it in your cart for tomorrow, or remove it to check out the rest.',
  )
  assert.equal(cartNotice({ reason: 'not-open', shopName: 'Gadget House' }), 'Ordering from this shop has not opened yet.')
})

test('without a reason the cart keeps its two existing texts', () => {
  assert.equal(cartNotice({}), null)
  assert.equal(cartNotice({ active: false, name: '' }), null)
  assert.equal(cartNotice({ reason: 'something-else' }), null)
  assert.equal(cartNotice(undefined), null)
})

test('a product with no shop and a product of any platform shop are the platform\'s; a seller\'s is not', () => {
  const scope = scopeOf([house(), second(), seller()], true)
  assert.equal(isPlatformProduct(scope, null), true)
  assert.equal(isPlatformProduct(scope, 'house'), true)
  assert.equal(isPlatformProduct(scope, 'bala'), true)
  assert.equal(isPlatformProduct(scope, 'v1'), false)
  assert.equal(isPlatformProduct(scope, 'gone'), false)
})

test('a shop the scope did not read (archived) is not the platform\'s', () => {
  const scope = scopeOf([house()], false)
  assert.equal(isPlatformProduct(scope, 'archived-seller-shop'), false)
})

test('only the house shop and products with no shop are the website\'s own Daraz shop', () => {
  const scope = scopeOf([house(), second(), seller()], true)
  assert.equal(isHouseProduct(scope, null), true)
  assert.equal(isHouseProduct(scope, 'house'), true)
  assert.equal(isHouseProduct(scope, 'bala'), false)
  assert.equal(isHouseProduct(scope, 'v1'), false)
})

test('with no house shop only a product with no shop is the website\'s own', () => {
  const scope = scopeOf([seller()], true)
  assert.equal(isHouseProduct(scope, null), true)
  assert.equal(isHouseProduct(scope, 'v1'), false)
  assert.equal(isPlatformProduct(scope, null), true)
})

test('a seller product accepts only featuredByAdmin, and only from an admin', () => {
  assert.deepEqual(sellerProductPatch({ featuredByAdmin: true }, true), { data: { featuredByAdmin: true } })
  assert.deepEqual(sellerProductPatch({ featuredByAdmin: false }, true), { data: { featuredByAdmin: false } })
  assert.deepEqual(sellerProductPatch({ featuredByAdmin: true }, false), { status: 403, error: 'Only an admin can feature a product' })
})

test('anything else sent for a seller product is refused, also beside featuredByAdmin', () => {
  const refused = { status: 409, error: SELLER_PRODUCT_READ_ONLY }
  assert.deepEqual(sellerProductPatch({ price: 1 }, true), refused)
  assert.deepEqual(sellerProductPatch({ featuredByAdmin: true, price: 1 }, true), refused)
  assert.deepEqual(sellerProductPatch({ isActive: false }, true), refused)
  assert.deepEqual(sellerProductPatch({}, true), refused)
  assert.deepEqual(sellerProductPatch(null, true), refused)
  assert.deepEqual(sellerProductPatch({ featuredByAdmin: 'yes' }, true), { status: 400, error: 'featuredByAdmin must be true or false' })
})

test('the product page shows buy buttons unless the product is a seller\'s', () => {
  assert.equal(orderingFor(null), 'open')
  assert.equal(orderingFor('not-open'), 'not-open')
  // A closed shop varies by the hour, so it is never baked into the cached page.
  assert.equal(orderingFor('closed'), 'open')
  assert.equal(orderingFor('hidden'), 'open')
})

test('with listings not live the house shop at its limit has no block and a seller product is hidden', () => {
  const scope = scopeOf([house({ dailyOrderLimit: 1, ordersToday: 1 }), seller()], false)
  assert.equal(blockFor(scope, 'house'), null)
  assert.equal(blockFor(scope, null), null)
  assert.equal(orderRefusal(blockFor(scope, 'v1'), 'Seller'), ITEM_UNAVAILABLE)
})

test('with listings live the house shop at its limit is refused by name and a seller product is not open while checkout is not live', () => {
  const scope = scopeOf([house({ dailyOrderLimit: 1, ordersToday: 1 }), seller()], true)
  assert.equal(orderRefusal(blockFor(scope, 'house'), 'TrendWave'), 'TrendWave is not taking orders right now. Please remove its items and try again.')
  assert.equal(blockFor(scope, null), 'closed')
  assert.deepEqual(cartFlagBlock(blockFor(scope, 'v1'), 'Seller'), { reason: 'not-open', shopName: 'Seller' })
})

// scope.ts reads today's counts only when listings are live (or the preview forces them
// live). These two tests are why that is safe: otherwise the counts change nothing.

test('with listings not live the scope is the same whatever today\'s counts are', () => {
  const shops = n => [house({ dailyOrderLimit: 1, ordersToday: n }), second(), { ...seller(), facts: facts({ dailyOrderLimit: 1, ordersToday: n }) }]
  assert.deepEqual(
    { ...scopeOf(shops(0), false), facts: null },
    { ...scopeOf(shops(50), false), facts: null },
  )
})

test('in legacy mode the scope is the same whatever today\'s counts are, with the switch on too', () => {
  const shops = n => [{ ...house({ dailyOrderLimit: 1, ordersToday: n }), catalogBackfilledAt: null }, seller()]
  for (const live of [false, true]) {
    assert.deepEqual(
      { ...scopeOf(shops(0), live), facts: null },
      { ...scopeOf(shops(50), live), facts: null },
    )
  }
})

test('with listings live the counts decide: the same shop is open at zero and closed at its limit', () => {
  assert.deepEqual(scopeOf([house({ dailyOrderLimit: 1, ordersToday: 0 })], true).orderShopIds, ['house'])
  assert.deepEqual(scopeOf([house({ dailyOrderLimit: 1, ordersToday: 1 })], true).orderShopIds, [])
})

// ── The second switch (piece 4) ──────────────────────────────────────────────

test('a busy shop gives the cart the right-now sentence, not the tomorrow one', () => {
  const sellingShop = { ...seller(), facts: facts({ selling: true, creditShort: true }) }
  const scope = buildScope([house(), sellingShop], { live: true, now, checkout: true })
  const block = blockFor(scope, 'v1')
  assert.equal(block, 'closed')
  const flag = cartFlagBlock(block, 'SEED Gadget House', scope.closed.v1)
  assert.deepEqual(flag, { reason: 'busy', shopName: 'SEED Gadget House' })
  assert.equal(cartNotice(flag), 'SEED Gadget House is not taking orders right now. Remove its items to check out the rest, or try again later.')
  assert.equal(cartNotice({ reason: 'busy' }), 'This shop is not taking orders right now. Remove its items to check out the rest, or try again later.')
  // Any other closed reason keeps the tomorrow sentence, and no reason passed is piece 3 exactly.
  assert.deepEqual(cartFlagBlock('closed', 'TrendWave', 'limit'), { reason: 'closed', shopName: 'TrendWave' })
  assert.deepEqual(cartFlagBlock('closed', 'TrendWave', undefined), cartFlagBlock('closed', 'TrendWave'))
  assert.deepEqual(cartFlagBlock('not-open', 'Seller', 'busy'), { reason: 'not-open', shopName: 'Seller' })
  // The order route's refusal is already neutral.
  assert.equal(orderRefusal(block, 'SEED Gadget House'), 'SEED Gadget House is not taking orders right now. Please remove its items and try again.')
})

test("the product page has buy buttons for a selling shop and not for another seller's", () => {
  const sellingShop = { ...seller(), facts: facts({ selling: true }) }
  const other = { id: 'v2', slug: 'other', catalogBackfilledAt: null, facts: facts() }
  const busy = { id: 'v3', slug: 'busy', catalogBackfilledAt: null, facts: facts({ selling: true, backlogFull: true }) }
  const on = buildScope([house(), sellingShop, other, busy], { live: true, now, checkout: true })
  assert.equal(orderingFor(blockFor(on, 'v1')), 'open')
  assert.equal(orderingFor(blockFor(on, 'v2')), 'not-open')
  // A busy selling shop varies by the hour: it is baked as open and its notice is a live fetch.
  assert.equal(orderingFor(blockFor(on, 'v3')), 'open')
  // With checkout off the selling shop is a seller's product like any other.
  const off = buildScope([house(), sellingShop, other, busy], { live: true, now })
  for (const id of ['v1', 'v2', 'v3']) assert.equal(orderingFor(blockFor(off, id)), 'not-open', id)
})

// ── Shop modes in the cart ───────────────────────────────────────────────────

const at2027 = new Date('2027-10-08T06:00:00Z')

test("a holiday shop's cart sentence names the last day, not tomorrow", () => {
  const flag = cartFlagBlock('closed', 'SEED Gadget House', { reason: 'holiday', until: '2027-10-17', held: false })
  assert.deepEqual(flag, { reason: 'closed', shopName: 'SEED Gadget House', why: 'holiday', until: '2027-10-17' })
  const text = cartNotice(flag, at2027)
  // 16 October 2027 is a Saturday.
  assert.equal(text, 'SEED Gadget House is on holiday until Saturday 16 October. Remove its items to check out the rest, or keep them for when it is back.')
  assert.doesNotMatch(text, /tomorrow|takes orders again/)
  // Read in another year, the year is said.
  assert.match(cartNotice(flag, new Date('2026-12-30T06:00:00Z')), /until Saturday 16 October 2027\./)
})

test("a vendor maintenance shop's cart sentence says try again later", () => {
  const flag = cartFlagBlock('closed', 'SEED Gadget House', { reason: 'maintenance', until: null, held: false })
  assert.deepEqual(flag, { reason: 'closed', shopName: 'SEED Gadget House', why: 'maintenance' })
  assert.equal(cartNotice(flag, at2027), 'SEED Gadget House is closed for a short while. Remove its items to check out the rest, or try again later.')
})

test('an admin hold\'s cart sentence is the plain one, never "a short while"', () => {
  const flag = cartFlagBlock('closed', 'SEED Gadget House', { reason: 'maintenance', held: true })
  assert.deepEqual(flag, { reason: 'closed', shopName: 'SEED Gadget House', why: 'hold' })
  const text = cartNotice(flag, at2027)
  assert.equal(text, 'SEED Gadget House is not taking orders right now. Remove its items to check out the rest.')
  assert.doesNotMatch(text, /short while|tomorrow/)
})

test("a cart-flags answer without why keeps today's sentence", () => {
  const today = 'SEED Gadget House is not taking orders today. Keep it in your cart for tomorrow, or remove it to check out the rest.'
  assert.equal(cartNotice({ reason: 'closed', shopName: 'SEED Gadget House' }, at2027), today)
  assert.equal(cartNotice({ reason: 'closed', shopName: 'SEED Gadget House', why: 'eclipse' }, at2027), today)
  // The daily reasons give no why, whichever way the reason is passed.
  for (const detail of ['limit', { reason: 'limit' }, { reason: 'paused', until: '2027-10-17' }, { reason: 'stale', held: true }, undefined]) {
    assert.deepEqual(cartFlagBlock('closed', 'SEED Gadget House', detail), { reason: 'closed', shopName: 'SEED Gadget House' })
  }
  assert.deepEqual(cartFlagBlock('closed', 'SEED Gadget House', { reason: 'busy' }), { reason: 'busy', shopName: 'SEED Gadget House' })
  assert.deepEqual(cartFlagBlock('not-open', 'SEED Gadget House', { reason: 'holiday', until: '2027-10-17' }), { reason: 'not-open', shopName: 'SEED Gadget House' })
  assert.equal(cartFlagBlock('hidden', 'SEED Gadget House', { reason: 'holiday', until: '2027-10-17' }), null)
})

test('a holiday whose date did not arrive never says tomorrow', () => {
  assert.equal(
    cartNotice({ reason: 'closed', shopName: 'SEED Gadget House', why: 'holiday', until: 'soon' }, at2027),
    'SEED Gadget House is not taking orders right now. Remove its items to check out the rest.',
  )
  assert.deepEqual(cartFlagBlock('closed', 'SEED Gadget House', { reason: 'holiday', until: 'soon' }), { reason: 'closed', shopName: 'SEED Gadget House', why: 'holiday' })
})

test('a product with no shop gives the holiday cart sentence when the house shop is on holiday', () => {
  const scope = buildScope([house({ holidayStart: '2026-11-25', holidayEnd: '2026-12-05' }), seller()], { live: true, now })
  assert.equal(blockFor(scope, null), 'closed')
  // The caller resolves a product with no shop to the house shop before it reads the maps.
  const sid = null ?? scope.houseShopId
  const flag = cartFlagBlock(blockFor(scope, null), 'TrendWave', { reason: scope.closed[sid], until: scope.closedUntil?.[sid], held: scope.held?.[sid] === true })
  assert.deepEqual(flag, { reason: 'closed', shopName: 'TrendWave', why: 'holiday', until: '2026-12-06' })
  assert.equal(cartNotice(flag, now), 'TrendWave is on holiday until Saturday 5 December. Remove its items to check out the rest, or keep them for when it is back.')
})
