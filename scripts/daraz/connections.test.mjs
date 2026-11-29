import test from 'node:test'
import assert from 'node:assert/strict'
import { syncable, catalogCopyable, HOUSE_SHOP_SQL, NO_HOUSE_SHOP, CATALOG_SHOPS_SQL, CATALOG_SHOP_BY_SLUG_SQL } from './connections.mjs'

const ok = { connectionStatus: 'CONNECTED', shopStatus: 'ACTIVE', vendorStatus: 'ACTIVE' }

test('a connected, active shop of an active vendor is synced', () => {
  assert.equal(syncable(ok), true)
})

test('a connection that needs re-authorizing or is disconnected is not synced', () => {
  assert.equal(syncable({ ...ok, connectionStatus: 'REAUTH_NEEDED' }), false)
  assert.equal(syncable({ ...ok, connectionStatus: 'DISCONNECTED' }), false)
})

test('a paused or archived shop is not synced', () => {
  assert.equal(syncable({ ...ok, shopStatus: 'PAUSED' }), false)
  assert.equal(syncable({ ...ok, shopStatus: 'ARCHIVED' }), false)
})

test('a vendor that is suspended, pending or rejected is not synced', () => {
  for (const vendorStatus of ['SUSPENDED', 'PENDING', 'REJECTED']) assert.equal(syncable({ ...ok, vendorStatus }), false)
})

// ── The catalog job's shops ──────────────────────────────────────────────────

const copyable = { ...ok, catalogSync: true, isHouse: false }

test('a connected, active shop with catalog copying on is copied by the catalog job', () => {
  assert.equal(catalogCopyable(copyable), true)
})

test('the house shop, a shop with copying off, and a shop the orders job would skip are not copied by it', () => {
  assert.equal(catalogCopyable({ ...copyable, isHouse: true }), false)
  assert.equal(catalogCopyable({ ...copyable, catalogSync: false }), false)
  assert.equal(catalogCopyable({ ...copyable, connectionStatus: 'REAUTH_NEEDED' }), false)
  assert.equal(catalogCopyable({ ...copyable, shopStatus: 'PAUSED' }), false)
  assert.equal(catalogCopyable({ ...copyable, vendorStatus: 'SUSPENDED' }), false)
})

test('the house shop is found when it is PAUSED and when it has no connection', () => {
  assert.ok(HOUSE_SHOP_SQL.includes("s.slug = 'trendwave'") && HOUSE_SHOP_SQL.includes('v.is_platform'))
  assert.ok(!HOUSE_SHOP_SQL.includes('c.status'), 'the house shop query looks at the connection')
  assert.ok(!HOUSE_SHOP_SQL.includes('daraz_connections'))
  assert.ok(!HOUSE_SHOP_SQL.includes("s.status = 'ACTIVE'"), 'the house shop query needs an ACTIVE shop')
  assert.ok(!/status/.test(HOUSE_SHOP_SQL), 'the house shop query filters by a status')
})

test('a house run on a database with no house shop row has no shop id and no price rule', () => {
  assert.deepEqual(NO_HOUSE_SHOP, { shopId: null, slug: 'trendwave', isHouse: true, pricePercent: 0, catalogSync: true, backfilled: false })
})

test('the catalog shop list leaves the house shop out and a fixture shop needs no connection', () => {
  assert.ok(CATALOG_SHOPS_SQL.includes("c.status = 'CONNECTED'") && CATALOG_SHOPS_SQL.includes("s.status = 'ACTIVE'") && CATALOG_SHOPS_SQL.includes("v.status = 'ACTIVE'"))
  assert.ok(CATALOG_SHOPS_SQL.includes("NOT (s.slug = 'trendwave' AND v.is_platform)"))
  assert.ok(!CATALOG_SHOP_BY_SLUG_SQL.includes('daraz_connections'))
  assert.ok(CATALOG_SHOP_BY_SLUG_SQL.includes("s.status <> 'ARCHIVED'") && CATALOG_SHOP_BY_SLUG_SQL.includes("NOT (s.slug = 'trendwave' AND v.is_platform)"))
})
