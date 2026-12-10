import test from 'node:test'
import assert from 'node:assert/strict'
import { bottomNavCurrent, cartLabel, footerGroups, hidesFooterOnPhone, accountHref } from './chrome.ts'

test('the bottom navigation marks Home only on the home page', () => {
  assert.equal(bottomNavCurrent('/', true), 'home')
  assert.equal(bottomNavCurrent('/products', true), null)
  assert.equal(bottomNavCurrent('/about', false), null)
})

test('the third entry is current on the shops list and a store page with the switch on, on deals with it off', () => {
  assert.equal(bottomNavCurrent('/shops', true), 'shops')
  assert.equal(bottomNavCurrent('/shop/seed-gadget-house', true), 'shops')
  assert.equal(bottomNavCurrent('/deals', true), null)
  assert.equal(bottomNavCurrent('/deals', false), 'deals')
  assert.equal(bottomNavCurrent('/shops', false), null)
  // A path that only starts with the same letters is not the shops list.
  assert.equal(bottomNavCurrent('/shopsy', true), null)
  assert.equal(bottomNavCurrent('/dealsx', false), null)
})

test('Cart is current on the cart page, Account on every account page', () => {
  assert.equal(bottomNavCurrent('/cart', true), 'cart')
  assert.equal(bottomNavCurrent('/checkout', true), null)
  assert.equal(bottomNavCurrent('/account', false), 'account')
  assert.equal(bottomNavCurrent('/account/orders/abc', false), 'account')
  assert.equal(bottomNavCurrent('/account/wishlist', true), 'account')
  assert.equal(bottomNavCurrent('/accounts', true), null)
})

test('something that is not a path marks nothing', () => {
  assert.equal(bottomNavCurrent(undefined, true), null)
  assert.equal(bottomNavCurrent(null, true), null)
  assert.equal(bottomNavCurrent('', true), null)
})

test('the cart is named with its count, one item or many', () => {
  assert.equal(cartLabel(0), 'Cart, 0 items')
  assert.equal(cartLabel(1), 'Cart, 1 item')
  assert.equal(cartLabel(5), 'Cart, 5 items')
  assert.equal(cartLabel(Number.NaN), 'Cart, 0 items')
  assert.equal(cartLabel(-2), 'Cart, 0 items')
})

test('the account entry goes to the account until the probe says signed out', () => {
  assert.equal(accountHref(undefined), '/account')
  assert.equal(accountHref(true), '/account')
  assert.equal(accountHref(false), '/login?returnTo=%2Faccount')
})

const CATS = [
  { slug: 'phones', name: 'Phones' },
  { slug: 'audio', name: 'Audio' },
  { slug: 'beauty', name: 'Beauty' },
  { slug: 'home', name: 'Home' },
]

test('the footer has Shop, Help and the store, with Shops only while the switch is on and Register your shop always', () => {
  const on = footerGroups({ siteName: 'Bala Pasa', categories: CATS, marketplace: true })
  assert.deepEqual(on.map(g => g.title), ['Shop', 'Help', 'Bala Pasa'])
  assert.deepEqual(on[0].links.map(l => l.label), ['All products', 'Deals', 'Shops', 'Phones', 'Audio', 'Beauty'])
  assert.deepEqual(on[0].links.map(l => l.href), ['/products', '/deals', '/shops', '/products?category=phones', '/products?category=audio', '/products?category=beauty'])
  assert.deepEqual(on[1].links.map(l => l.label), ['Track order', 'FAQ', 'Shipping policy', 'Refund policy', 'Cancellation policy', 'Contact us'])
  assert.deepEqual(on[1].links.map(l => l.href), ['/track-order', '/faq', '/shipping-policy', '/refund-policy', '/cancellation-policy', '/contact'])
  assert.deepEqual(on[2].links.map(l => l.label), ['About', 'Register your shop', 'Privacy', 'Terms'])
  assert.deepEqual(on[2].links.map(l => l.href), ['/about', '/sell', '/privacy', '/terms'])

  const off = footerGroups({ siteName: 'Bala Pasa', categories: CATS, marketplace: false })
  assert.deepEqual(off[0].links.map(l => l.label), ['All products', 'Deals', 'Phones', 'Audio', 'Beauty'])
  assert.deepEqual(off[2].links.map(l => l.label), ['About', 'Register your shop', 'Privacy', 'Terms'])
  assert.deepEqual(off[2].links.map(l => l.href), ['/about', '/sell', '/privacy', '/terms'])
})

test('the footer names at most three categories, and a category slug is escaped in its link', () => {
  const g = footerGroups({ siteName: 'S', categories: [{ slug: 'a b&c', name: 'A' }], marketplace: false })
  assert.deepEqual(g[0].links.map(l => l.href), ['/products', '/deals', '/products?category=a%20b%26c'])
  assert.equal(footerGroups({ siteName: 'S', categories: CATS, marketplace: false })[0].links.length, 5)
})

test('a store with no name still has a third group title', () => {
  assert.equal(footerGroups({ siteName: '  ', categories: [], marketplace: false })[2].title, 'About the store')
})

test('the footer is left off a phone on the cart and the checkout only', () => {
  assert.equal(hidesFooterOnPhone('/cart'), true)
  assert.equal(hidesFooterOnPhone('/checkout'), true)
  assert.equal(hidesFooterOnPhone('/checkout/'), true)
  // The pages after checkout have no action bar, so they keep the footer.
  assert.equal(hidesFooterOnPhone('/checkout/success'), false)
  assert.equal(hidesFooterOnPhone('/checkout/failed'), false)
  assert.equal(hidesFooterOnPhone('/cartography'), false)
  assert.equal(hidesFooterOnPhone('/'), false)
  assert.equal(hidesFooterOnPhone(null), false)
})
