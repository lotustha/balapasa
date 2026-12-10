import test from 'node:test'
import assert from 'node:assert/strict'
import { panelNav } from './panel-nav.ts'

// Invented abilities only. `can` is the shape GET /api/vendor/me answers.
const all = {
  orders: true, syncLog: true, products: true, team: true, account: true, shops: true,
  siteOrders: true, manageSiteOrders: true, money: true, credit: true, promote: true,
}
const platformAdmin = { ...all, siteOrders: false, manageSiteOrders: false, money: false, credit: false, promote: false }
const housePacker = { orders: true, syncLog: false, products: false, team: false, account: false, shops: false,
  siteOrders: false, manageSiteOrders: false, money: false, credit: false, promote: false }
const sellerPacker = { ...housePacker, siteOrders: true }
const hrefs = items => items.map(i => i.href)
const shorts = items => items.map(i => i.short)

test('the platform vendor keeps its menu and its six phone tabs, with no More', () => {
  const nav = panelNav(true, platformAdmin)
  assert.deepEqual(hrefs(nav.sidebar), ['/vendor', '/vendor/orders', '/vendor/products', '/vendor/sync-log', '/vendor/team', '/vendor/account'])
  assert.deepEqual(hrefs(nav.tabs), hrefs(nav.sidebar))
  assert.deepEqual(shorts(nav.tabs), ['Shops', 'Orders', 'Items', 'Sync', 'Team', 'Account'])
  assert.deepEqual(nav.more, [])
  // Even an answer that wrongly said yes would not add Website or Credit for the platform.
  assert.deepEqual(hrefs(panelNav(true, all).sidebar), hrefs(nav.sidebar))
  const packer = panelNav(true, housePacker)
  assert.deepEqual(shorts(packer.tabs), ['Shops', 'Orders'])
  assert.deepEqual(packer.more, [])
})

test("a seller owner's phone bar is Shops, Website, Daraz, Items, More; More holds the rest", () => {
  const nav = panelNav(false, all)
  assert.deepEqual(hrefs(nav.sidebar), ['/vendor', '/vendor/site-orders', '/vendor/orders', '/vendor/products', '/vendor/credit', '/vendor/promote', '/vendor/sync-log', '/vendor/team', '/vendor/account'])
  assert.deepEqual(shorts(nav.tabs), ['Shops', 'Website', 'Daraz', 'Items'])
  assert.deepEqual(hrefs(nav.more), ['/vendor/credit', '/vendor/promote', '/vendor/sync-log', '/vendor/team', '/vendor/account'])
  // Every tab word fits a fifth of 360px.
  for (const t of [...nav.tabs, { short: 'More' }]) assert.ok(t.short.length <= 7, t.short)
})

test('a manager has no Credit entry anywhere', () => {
  const manager = { ...all, team: false, account: false, shops: false, credit: false, promote: false }
  const nav = panelNav(false, manager)
  assert.equal(hrefs(nav.sidebar).includes('/vendor/credit'), false)
  assert.equal(hrefs(nav.more).includes('/vendor/credit'), false)
  assert.deepEqual(hrefs(nav.more), ['/vendor/sync-log'])
})

test("a seller packer's More is left out when it would be empty", () => {
  const nav = panelNav(false, sellerPacker)
  assert.deepEqual(shorts(nav.tabs), ['Shops', 'Website', 'Daraz'])
  assert.deepEqual(nav.more, [])
})

test('a suspended owner sees the Credit page alone', () => {
  const nav = panelNav(false, all, { creditOnly: true })
  assert.deepEqual(hrefs(nav.sidebar), ['/vendor/credit'])
  assert.deepEqual(hrefs(nav.tabs), ['/vendor/credit'])
  assert.deepEqual(nav.more, [])
})
