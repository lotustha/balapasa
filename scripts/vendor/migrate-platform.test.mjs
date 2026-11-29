import test from 'node:test'
import assert from 'node:assert/strict'
import { planMigration, dropLegacyAllowed, reconnectCheck } from './migrate-platform-plan.mjs'

const ON = { ordersBalapasa: true, ordersTrendwave: true }
const empty = () => ({
  vendor: null,
  shops: { trendwave: null, balapasa: null },
  legacy: { trendwave: { tokens: true, cursor: true }, balapasa: { tokens: true, cursor: true } },
  unassignedOrders: { trendwave: 100, balapasa: 1 },
  controls: ON,
  indexExists: false,
})
const migrated = () => ({
  vendor: { id: 'v' },
  shops: { trendwave: { id: 't', hasTokens: true }, balapasa: { id: 'b', hasTokens: true } },
  legacy: { trendwave: { tokens: true, cursor: true }, balapasa: { tokens: true, cursor: true } },
  unassignedOrders: { trendwave: 0, balapasa: 0 },
  controls: ON,
  indexExists: true,
})
const types = actions => actions.map(a => (a.slug ? `${a.type}:${a.slug}` : a.type))

test('a fresh database gets the vendor, both shops, their connections, the order backfill and the index', () => {
  assert.deepEqual(types(planMigration(empty())), [
    'create-vendor',
    'create-shop:trendwave', 'connect:trendwave', 'backfill-orders:trendwave',
    'create-shop:balapasa', 'connect:balapasa', 'backfill-orders:balapasa',
    'create-index',
  ])
})

test('a migrated database has nothing left to do', () => {
  assert.deepEqual(planMigration(migrated()), [])
})

test('a shop that exists without tokens is connected, but not created again', () => {
  const state = migrated()
  state.shops.balapasa.hasTokens = false
  assert.deepEqual(types(planMigration(state)), ['connect:balapasa'])
})

test('a shop with no legacy tokens is created but not connected', () => {
  const state = empty()
  state.legacy.balapasa = { tokens: false, cursor: false }
  assert.equal(types(planMigration(state)).includes('connect:balapasa'), false)
  assert.equal(types(planMigration(state)).includes('create-shop:balapasa'), true)
})

test('orders copied after a first run are still pointed at their shop', () => {
  const state = migrated()
  state.unassignedOrders.trendwave = 3
  assert.deepEqual(types(planMigration(state)), ['backfill-orders:trendwave'])
})

test('a shop whose orders were switched off in settings is created paused, and only at creation', () => {
  const state = empty()
  state.controls = { ordersBalapasa: false, ordersTrendwave: true }
  const create = planMigration(state).find(a => a.type === 'create-shop' && a.slug === 'balapasa')
  assert.equal(create.status, 'PAUSED')
  assert.equal(planMigration(state).find(a => a.type === 'create-shop' && a.slug === 'trendwave').status, 'ACTIVE')
  // Later runs never pause a shop somebody has since resumed.
  const later = migrated()
  later.controls = { ordersBalapasa: false, ordersTrendwave: true }
  assert.deepEqual(planMigration(later), [])
})

const connected = (connectedAt, lastSyncAt) => ({ status: 'CONNECTED', connectedAt, lastSyncAt })
const T0 = new Date('2026-12-01T00:00:00Z')
const T1 = new Date('2026-12-01T00:20:00Z')

test('legacy rows may be dropped once both shops have synced from their connection', () => {
  assert.equal(dropLegacyAllowed({ trendwave: connected(T0, T1), balapasa: connected(T0, T1) }), true)
})

test('legacy rows stay while either shop has not synced since connecting', () => {
  assert.equal(dropLegacyAllowed({ trendwave: connected(T0, T1), balapasa: connected(T0, null) }), false)
  assert.equal(dropLegacyAllowed({ trendwave: connected(T1, T0), balapasa: connected(T0, T1) }), false)
})

test('legacy rows stay while a shop is missing or not connected', () => {
  assert.equal(dropLegacyAllowed({ trendwave: connected(T0, T1), balapasa: null }), false)
  assert.equal(dropLegacyAllowed({ trendwave: connected(T0, T1), balapasa: { ...connected(T0, T1), status: 'REAUTH_NEEDED' } }), false)
})

test('reconnecting needs the shop to exist and fresh tokens in the environment', () => {
  assert.deepEqual(reconnectCheck({ shopExists: true, envTokens: true }), { ok: true })
  assert.deepEqual(reconnectCheck({ shopExists: false, envTokens: true }), { ok: false, error: 'no such platform shop' })
  assert.equal(reconnectCheck({ shopExists: true, envTokens: false }).ok, false)
})
