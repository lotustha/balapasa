import { test } from 'node:test'
import assert from 'node:assert/strict'
import { offerIdOf, offerRefusal, offerLine, offerUnitPrice, offersForPage, offersForVariant } from './offer-line.ts'
import { buildScope } from './catalog/shop-state.ts'

// What priceOrderLines (src/lib/order-pricing.ts) decides for a line bought from a store offer, and
// what the product page may list. The scope is built by shop-state's own buildScope, so "open"
// here means what it means at the till.

const NOW = new Date('2026-12-10T06:00:00Z')
const facts = (over = {}) => ({
  status: 'ACTIVE', listed: true, vendorStatus: 'ACTIVE', isPlatform: true, dailyOrderLimit: null,
  ordersToday: 0, catalogSyncedAt: NOW, ...over,
})
const shops = [
  { id: 'shop-FAKE-house', slug: 'trendwave', catalogBackfilledAt: NOW, facts: facts() },
  { id: 'shop-FAKE-bala', slug: 'balapasa', catalogBackfilledAt: null, facts: facts() },
  { id: 'shop-FAKE-seller', slug: 'gadget-house', catalogBackfilledAt: null, facts: facts({ isPlatform: false, selling: true }) },
]
const scope = buildScope(shops, { live: true, checkout: true, now: NOW })
const closedScope = buildScope(
  [shops[0], { ...shops[1], facts: facts({ dailyOrderLimit: 5, ordersToday: 5 }) }, shops[2]],
  { live: true, checkout: true, now: NOW },
)
const hiddenScope = buildScope([shops[0], { ...shops[1], facts: facts({ status: 'ARCHIVED' }) }, shops[2]], { live: true, checkout: true, now: NOW })

const offer = (over = {}) => ({
  id: 'off-FAKE-1', productId: 'p-FAKE-1', variantId: null, shopId: 'shop-FAKE-bala',
  price: 1200, salePrice: 1100, stock: 4, isActive: true, ...over,
})
const line = { productId: 'p-FAKE-1', variantId: null }

test('offerIdOf: a non-empty string is an offer; anything else is a line as before offers', () => {
  assert.equal(offerIdOf('off-FAKE-1'), 'off-FAKE-1')
  for (const v of [undefined, null, '', 0, {}, ['x'], 'x'.repeat(65)]) assert.equal(offerIdOf(v), null)
})

test('a platform shop that is open: the offer is sold at its own sale price, in its own shop', () => {
  assert.equal(offerRefusal(offer(), line, scope), null)
  assert.deepEqual(offerLine({ line, offer: offer(), activeVariantIds: [], scope }), { ok: true, price: 1100, shopId: 'shop-FAKE-bala' })
  // No sale price: the price.
  assert.equal(offerLine({ line, offer: offer({ salePrice: null }), activeVariantIds: [], scope }).price, 1200)
  assert.equal(offerUnitPrice({ price: 900, salePrice: 0 }), 900)
})

test('refused: an offer that does not exist', () => {
  assert.deepEqual(offerLine({ line, offer: undefined, activeVariantIds: [], scope }), { ok: false, refusal: 'missing' })
})

test('refused: an offer of another product, or of another option of this one', () => {
  assert.equal(offerRefusal(offer({ productId: 'p-FAKE-2' }), line, scope), 'wrong-line')
  assert.equal(offerRefusal(offer({ variantId: 'v-FAKE-1' }), line, scope), 'wrong-line')
  assert.equal(offerRefusal(offer(), { productId: 'p-FAKE-1', variantId: 'v-FAKE-1' }, scope), 'wrong-line')
  assert.equal(offerRefusal(offer({ variantId: 'v-FAKE-1' }), { productId: 'p-FAKE-1', variantId: 'v-FAKE-2' }, scope), 'wrong-line')
  assert.equal(offerRefusal(offer({ variantId: 'v-FAKE-1' }), { productId: 'p-FAKE-1', variantId: 'v-FAKE-1' }, scope), null)
})

test('refused: an offer whose option was taken off sale on the product', () => {
  const o = offer({ variantId: 'v-FAKE-1' })
  const l = { productId: 'p-FAKE-1', variantId: 'v-FAKE-1' }
  assert.deepEqual(offerLine({ line: l, offer: o, activeVariantIds: ['v-FAKE-2'], scope }), { ok: false, refusal: 'option-gone' })
  assert.equal(offerLine({ line: l, offer: o, activeVariantIds: ['v-FAKE-1'], scope }).ok, true)
})

test('refused: an offer the admin switched off', () => {
  assert.equal(offerRefusal(offer({ isActive: false }), line, scope), 'inactive')
})

test('refused: an offer of a shop that is closed (named to the customer) or not public', () => {
  assert.equal(offerRefusal(offer(), line, closedScope), 'closed')
  assert.equal(offerRefusal(offer(), line, hiddenScope), 'hidden')
})

test('refused in v1: an outside seller\'s offer, even a selling shop that is open', () => {
  assert.ok(scope.vendorOrderShopIds.includes('shop-FAKE-seller'))
  assert.equal(offerRefusal(offer({ shopId: 'shop-FAKE-seller' }), line, scope), 'not-platform')
})

test('legacy mode (shops not switched on): no offer can be ordered', () => {
  const legacy = buildScope([{ ...shops[0], catalogBackfilledAt: null }, shops[1]], { live: true, now: NOW })
  assert.equal(legacy.legacy, true)
  assert.notEqual(offerRefusal(offer(), line, legacy), null)
})

const withShop = o => ({ ...o, shop: { name: 'Bala Pasa', slug: 'balapasa', logo: null } })

test('offersForPage: only what the till would sell, in stock, not the product\'s own shop, cheapest first', () => {
  const list = offersForPage([
    withShop(offer({ id: 'off-FAKE-a', price: 1500, salePrice: null })),
    withShop(offer({ id: 'off-FAKE-b', price: 1300, salePrice: 1000 })),
    withShop(offer({ id: 'off-FAKE-off', isActive: false })),
    withShop(offer({ id: 'off-FAKE-empty', stock: 0 })),
    withShop(offer({ id: 'off-FAKE-seller', shopId: 'shop-FAKE-seller' })),
    withShop(offer({ id: 'off-FAKE-own', shopId: 'shop-FAKE-house' })),
  ], 'shop-FAKE-house', scope)
  assert.deepEqual(list.map(o => o.id), ['off-FAKE-b', 'off-FAKE-a'])
  // Nothing of Daraz travels to the page.
  assert.deepEqual(Object.keys(list[0]).sort(), ['id', 'price', 'salePrice', 'shop', 'stock', 'variantId'])
  assert.deepEqual(offersForPage([withShop(offer())], 'shop-FAKE-house', closedScope), [])
})

test('offersForVariant: the chosen option\'s offers; a product with no options has offers with none', () => {
  const list = [{ id: 'a', variantId: 'v-FAKE-1' }, { id: 'b', variantId: 'v-FAKE-2' }, { id: 'c', variantId: null }]
  assert.deepEqual(offersForVariant(list, 'v-FAKE-1').map(o => o.id), ['a'])
  assert.deepEqual(offersForVariant(list, null).map(o => o.id), ['c'])
})
