import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { accountNav, currentEntry, REGISTER_SHOP } from './account-nav.ts'

const TODAY = [
  '/account/orders', '/account/subscriptions', '/account/invoices', '/account/addresses',
  '/account/wishlist', '/account/store-credit', '/account/loyalty', '/account/referrals',
  '/account/profile',
]

test("the nine entries are in today's order", () => {
  const nav = accountNav(false)
  assert.deepEqual(nav.map(e => e.href), TODAY)
  for (const e of nav) {
    assert.ok(e.label.length > 0)
    assert.ok(e.icon.length > 0)
  }
})

test("today's order is the one the Classic account page lists", () => {
  const src = readFileSync(new URL('../../app/(shop)/account/page.tsx', import.meta.url), 'utf8')
  const block = src.slice(src.indexOf('const NAV = ['), src.indexOf(']', src.indexOf('const NAV = [')))
  const hrefs = [...block.matchAll(/href: '([^']+)'/g)].map(m => m[1])
  assert.deepEqual(hrefs, TODAY)
})

test('Followed shops comes after Wishlist, and only with the switch on', () => {
  assert.equal(accountNav(false).some(e => e.href === '/account/following'), false)
  const on = accountNav(true).map(e => e.href)
  assert.equal(on.length, 10)
  assert.equal(on[on.indexOf('/account/wishlist') + 1], '/account/following')
  assert.equal(accountNav(true).find(e => e.href === '/account/following').label, 'Followed shops')
  assert.deepEqual(on.filter(h => h !== '/account/following'), TODAY)
})

test("an order's own page marks Orders as current", () => {
  const nav = accountNav(true)
  assert.equal(currentEntry('/account/orders', nav), '/account/orders')
  assert.equal(currentEntry('/account/orders/abc-123', nav), '/account/orders')
  assert.equal(currentEntry('/account/orders/abc-123/return', nav), '/account/orders')
  assert.equal(currentEntry('/account/following', nav), '/account/following')
  assert.equal(currentEntry('/account/profile/', nav), '/account/profile')
})

test('Register your shop leads to /sell and is never an account entry', () => {
  assert.deepEqual(REGISTER_SHOP, { href: '/sell', label: 'Register your shop', icon: 'store' })
  for (const marketplace of [false, true]) assert.equal(accountNav(marketplace).some(e => e.href === '/sell'), false)
  const frame = readFileSync(new URL('../../components/market/MarketAccountFrame.tsx', import.meta.url), 'utf8')
  assert.match(frame, /REGISTER_SHOP\.href/)
  const classic = readFileSync(new URL('../../app/(shop)/account/page.tsx', import.meta.url), 'utf8')
  assert.match(classic, /href: '\/sell'/)
})

test('the overview, an unknown page and a look-alike prefix mark nothing', () => {
  const nav = accountNav(false)
  assert.equal(currentEntry('/account', nav), null)
  assert.equal(currentEntry('/account/setup', nav), null)
  assert.equal(currentEntry('/account/ordersx', nav), null)
  assert.equal(currentEntry('/account/following', nav), null)
  assert.equal(currentEntry(null, nav), null)
  assert.equal(currentEntry('', nav), null)
})
