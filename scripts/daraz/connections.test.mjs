import test from 'node:test'
import assert from 'node:assert/strict'
import { syncable, catalogCopyable, HOUSE_SHOP_SQL, NO_HOUSE_SHOP, CATALOG_SHOPS_SQL, CATALOG_SHOP_BY_SLUG_SQL, SAVE_TOKENS_SQL, saveTokensParams, DISCONNECT_SQL } from './connections.mjs'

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

// ── The blacklist ────────────────────────────────────────────────────────────

import { SYNCABLE_SHOPS_SQL, REAUTH_SHOPS_SQL } from './connections.mjs'
import { readFileSync as readSource } from 'node:fs'

test('a banned shop or a banned seller is neither syncable nor copyable', () => {
  for (const ban of [{ shopBanned: true }, { vendorBanned: true }, { shopBanned: true, vendorBanned: true }]) {
    assert.equal(syncable({ ...ok, ...ban }), false, JSON.stringify(ban))
    assert.equal(catalogCopyable({ ...copyable, ...ban }), false, JSON.stringify(ban))
  }
  // Not banned, or the flags missing: as today.
  assert.equal(syncable({ ...ok, shopBanned: false, vendorBanned: false }), true)
  assert.equal(syncable(ok), true)
  assert.equal(catalogCopyable({ ...copyable, shopBanned: false, vendorBanned: false }), true)
  assert.equal(catalogCopyable(copyable), true)
})

test('the four shop SQLs carry the ban condition and the house SQL does not', () => {
  for (const [name, sql] of Object.entries({ CATALOG_SHOPS_SQL, CATALOG_SHOP_BY_SLUG_SQL, SYNCABLE_SHOPS_SQL, REAUTH_SHOPS_SQL })) {
    assert.ok(sql.includes('AND s.banned_at IS NULL AND v.banned_at IS NULL'), `${name} does not leave out banned shops`)
  }
  assert.ok(!HOUSE_SHOP_SQL.includes('banned_at'), 'the house shop query reads the ban')
  assert.ok(SYNCABLE_SHOPS_SQL.includes("c.status = 'CONNECTED'") && REAUTH_SHOPS_SQL.includes("c.status = 'REAUTH_NEEDED'"))
  // The shared SELECT behind loadConnection names both bans, and loadConnection maps them.
  const text = readSource(new URL('./connections.mjs', import.meta.url), 'utf8')
  assert.match(text, /s\.banned_at IS NOT NULL AS shop_banned, v\.banned_at IS NOT NULL AS vendor_banned/)
  assert.match(text, /shopBanned: Boolean\(row\.shop_banned\), vendorBanned: Boolean\(row\.vendor_banned\)/)
})

// ── Saving tokens: a renewal and a seller's connect ──────────────────────────

const toks = { accessToken: 'a', refreshToken: 'r', expiresAt: Date.UTC(2027, 0, 1), refreshExpiresAt: Date.UTC(2027, 5, 1) }

test('a renewal passes no seller details, so who the account is stays as stored', () => {
  const p = saveTokensParams('id1', 'shop1', 'sealed', toks)
  assert.deepEqual(p.slice(5), [null, null, false, null])
  assert.ok(SAVE_TOKENS_SQL.includes('seller_id = COALESCE(daraz_connections.seller_id, EXCLUDED.seller_id)'))
  assert.ok(SAVE_TOKENS_SQL.includes('connected_at = CASE WHEN $8::boolean THEN now() ELSE daraz_connections.connected_at END'))
  assert.ok(SAVE_TOKENS_SQL.includes('ELSE daraz_connections.account_name END'))
  assert.ok(SAVE_TOKENS_SQL.includes('reauth_emailed_at = CASE WHEN $8::boolean THEN NULL ELSE daraz_connections.reauth_emailed_at END'))
})

test('a connect writes the seller id, account name, connected_at and an orders floor', () => {
  const floor = new Date(Date.UTC(2026, 11, 10))
  const p = saveTokensParams('id1', 'shop1', 'sealed', toks, { sellerId: '300123', accountName: 'Ram Gadgets', ordersFrom: floor })
  assert.deepEqual(p.slice(5), ['300123', 'Ram Gadgets', true, floor])
  assert.deepEqual(p.slice(0, 5), ['id1', 'shop1', 'sealed', new Date(toks.expiresAt), new Date(toks.refreshExpiresAt)])
})

test('a reconnect never moves an orders floor the shop already has, and never stores tokens unsealed', () => {
  assert.ok(SAVE_TOKENS_SQL.includes('orders_from = COALESCE(daraz_connections.orders_from, EXCLUDED.orders_from)'))
  assert.ok(!saveTokensParams('i', 's', 'v1.x.y.z', toks).includes('a'), 'the plain access token is in the parameters')
})

test('disconnecting clears the tokens, keeps the seller id, and leaves a banned shop alone', () => {
  assert.ok(DISCONNECT_SQL.includes("status = 'DISCONNECTED'") && DISCONNECT_SQL.includes('tokens_enc = NULL'))
  assert.ok(!DISCONNECT_SQL.includes('seller_id'))
  assert.ok(DISCONNECT_SQL.includes('banned_at IS NULL'))
})
