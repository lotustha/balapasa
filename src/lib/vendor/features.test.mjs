import test from 'node:test'
import assert from 'node:assert/strict'
import { FEATURES, isFeatureKey, LOCKED_SENTENCE, planChange, effectiveFeatures } from './features.ts'

const LIVE = { status: 'ACTIVE', bannedAt: null }
const allBuilt = { built: () => true }

test('the list holds exactly the nine keys, none built yet', () => {
  assert.deepEqual(FEATURES.map(f => f.key).sort(), ['books', 'daraz.clone', 'daraz.publish', 'pos', 'products.autopublish', 'products.edit', 'site.domain', 'site.subdomain', 'stock'])
  assert.ok(FEATURES.every(f => f.built === false))
})

test('groups, dependencies, copy and the locked sentence', () => {
  const by = Object.fromEntries(FEATURES.map(f => [f.key, f]))
  assert.deepEqual(
    Object.fromEntries(FEATURES.map(f => [f.key, f.dependsOn])),
    {
      'products.edit': null, 'products.autopublish': 'products.edit', 'daraz.clone': null, 'daraz.publish': 'products.edit',
      pos: 'products.edit', stock: 'products.edit', books: null, 'site.subdomain': null, 'site.domain': 'site.subdomain',
    },
  )
  assert.equal(by['products.edit'].group, 'Catalog')
  assert.equal(by['daraz.clone'].group, 'Daraz')
  assert.equal(by.books.group, 'Selling tools')
  assert.equal(by['site.domain'].group, 'Website')
  assert.equal(by.pos.label, 'Counter sales (POS)')
  for (const f of FEATURES) {
    assert.ok(f.forAdmin && f.forSeller, f.key)
    assert.ok(!/—/.test(f.label + f.forAdmin + f.forSeller), f.key)
  }
  assert.equal(LOCKED_SENTENCE, 'Not switched on for this shop. Ask Bala Pasa to turn it on.')
})

test('isFeatureKey', () => {
  assert.equal(isFeatureKey('pos'), true)
  assert.equal(isFeatureKey('nope'), false)
  assert.equal(isFeatureKey(3), false)
})

test('an unknown key and a non-boolean are refused', () => {
  assert.equal(planChange(new Set(), 'nope', true).ok, false)
  assert.equal(planChange(new Set(), 'pos', 'yes').ok, false)
})

test('a key that is not built cannot be switched on, but can be switched off', () => {
  assert.match(planChange(new Set(), 'books', true).error, /not built yet/i)
  assert.deepEqual(planChange(new Set(['books']), 'books', false), { ok: true, writes: [{ key: 'books', enabled: false }] })
})

test('switching on needs the dependency on; the refusal names it', () => {
  const r = planChange(new Set(), 'pos', true, allBuilt)
  assert.equal(r.ok, false); assert.match(r.error, /Product editor/)
})

test('switching on with the dependency on and built is allowed', () => {
  assert.deepEqual(planChange(new Set(['products.edit']), 'pos', true, allBuilt), { ok: true, writes: [{ key: 'pos', enabled: true }] })
  assert.deepEqual(planChange(new Set(), 'products.edit', true, allBuilt), { ok: true, writes: [{ key: 'products.edit', enabled: true }] })
})

test('the built check comes before the dependency check', () => {
  assert.match(planChange(new Set(), 'pos', true).error, /not built yet/i)
})

test('switching a dependency off switches its dependents off in the same plan', () => {
  const r = planChange(new Set(['products.edit', 'pos', 'daraz.publish', 'books']), 'products.edit', false)
  assert.deepEqual(r.writes.map(w => w.key).sort(), ['daraz.publish', 'pos', 'products.edit'])
  assert.ok(r.writes.every(w => w.enabled === false))
})

test('the cascade is transitive and skips dependents that are already off', () => {
  const r = planChange(new Set(['site.subdomain', 'site.domain']), 'site.subdomain', false)
  assert.deepEqual(r.writes.map(w => w.key).sort(), ['site.domain', 'site.subdomain'])
  const r2 = planChange(new Set(['products.edit']), 'products.edit', false)
  assert.deepEqual(r2.writes, [{ key: 'products.edit', enabled: false }])
})

test('no change is an empty plan, not an error', () => {
  assert.deepEqual(planChange(new Set(), 'books', false), { ok: true, writes: [] })
  assert.deepEqual(planChange(new Set(['books']), 'books', true), { ok: true, writes: [] })
  assert.deepEqual(planChange(new Set(['pos']), 'pos', true, allBuilt), { ok: true, writes: [] })
})

test('a banned or archived shop has nothing on; an unknown stored key is ignored', () => {
  const rows = [{ key: 'pos', enabled: true }, { key: 'old.key', enabled: true }]
  assert.equal(effectiveFeatures(rows, LIVE).pos, true)
  assert.equal(effectiveFeatures(rows, { status: 'ACTIVE', bannedAt: new Date() }).pos, false)
  assert.equal(effectiveFeatures(rows, { status: 'ARCHIVED', bannedAt: null }).pos, false)
  assert.equal('old.key' in effectiveFeatures(rows, LIVE), false)
})

test('every key has an entry, false when there is no row or the row is off', () => {
  const out = effectiveFeatures([{ key: 'stock', enabled: false }], LIVE)
  assert.equal(Object.keys(out).length, 9)
  assert.ok(Object.values(out).every(v => v === false))
})

test('a paused shop keeps its features', () => {
  assert.equal(effectiveFeatures([{ key: 'pos', enabled: true }], { status: 'PAUSED', bannedAt: null }).pos, true)
})

test('an enabled row with a paused reason counts as off', () => {
  const rows = [{ key: 'pos', enabled: true, pausedReason: 'PLAN' }]
  assert.equal(effectiveFeatures(rows, LIVE).pos, false)
  assert.equal(effectiveFeatures([{ key: 'pos', enabled: true, pausedReason: null }], LIVE).pos, true)
})
