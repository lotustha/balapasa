import test from 'node:test'
import assert from 'node:assert/strict'
import { FEATURES, isFeatureKey, LOCKED_SENTENCE, planChange, effectiveFeatures, toolRows, changeShopFeature, cleanNote, NOTE_MAX } from './features.ts'

const LIVE = { status: 'ACTIVE', bannedAt: null }
const allBuilt = { built: () => true }

test('the list holds exactly the nine keys; the product editor and publishing without review are built', () => {
  assert.deepEqual(FEATURES.map(f => f.key).sort(), ['books', 'daraz.clone', 'daraz.publish', 'pos', 'products.autopublish', 'products.edit', 'site.domain', 'site.subdomain', 'stock'])
  assert.deepEqual(FEATURES.filter(f => f.built).map(f => f.key), ['products.edit', 'products.autopublish'])
})

test('a built feature names the seller\'s page for it; one that is not built names none', () => {
  const by = Object.fromEntries(FEATURES.map(f => [f.key, f]))
  assert.equal(by['products.edit'].href, '/vendor/products')
  // It changes how saves behave and has no page: its row shows On without a second Open products link.
  assert.equal(by['products.autopublish'].href, null)
  for (const f of FEATURES.filter(f => !f.built)) assert.equal(f.href, null, f.key)
})

test('with the real flags, an admin can switch the product editor on, then publishing without review', () => {
  assert.deepEqual(planChange(new Set(), 'products.edit', true), { ok: true, writes: [{ key: 'products.edit', enabled: true }] })
  assert.deepEqual(planChange(new Set(['products.edit']), 'products.autopublish', true), { ok: true, writes: [{ key: 'products.autopublish', enabled: true }] })
  assert.deepEqual(planChange(new Set(), 'products.autopublish', true), { ok: false, error: 'Publish without review needs Product editor switched on first.' })
  assert.deepEqual(planChange(new Set(['products.edit', 'products.autopublish']), 'products.edit', false), {
    ok: true, writes: [{ key: 'products.edit', enabled: false }, { key: 'products.autopublish', enabled: false }],
  })
})

test('with the real flags, counter sales is still refused with the same words', () => {
  assert.deepEqual(planChange(new Set(['products.edit']), 'pos', true), { ok: false, error: 'Counter sales (POS) is not built yet.' })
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
  const rows = [{ key: 'products.edit', enabled: true }, { key: 'pos', enabled: true }, { key: 'old.key', enabled: true }]
  assert.equal(effectiveFeatures(rows, LIVE).pos, true)
  assert.equal(effectiveFeatures(rows, { status: 'ACTIVE', bannedAt: new Date() }).pos, false)
  assert.equal(effectiveFeatures(rows, { status: 'ARCHIVED', bannedAt: null }).pos, false)
  assert.ok(Object.values(effectiveFeatures(rows, { status: 'ARCHIVED', bannedAt: null })).every(v => v === false))
  assert.equal('old.key' in effectiveFeatures(rows, LIVE), false)
})

test('every key has an entry, false when there is no row or the row is off', () => {
  const out = effectiveFeatures([{ key: 'stock', enabled: false }], LIVE)
  assert.equal(Object.keys(out).length, 9)
  assert.ok(Object.values(out).every(v => v === false))
})

test('a paused shop keeps its features', () => {
  assert.equal(effectiveFeatures([{ key: 'books', enabled: true }], { status: 'PAUSED', bannedAt: null }).books, true)
})

test('an enabled row with a paused reason counts as off', () => {
  const rows = [{ key: 'books', enabled: true, pausedReason: 'PLAN' }]
  assert.equal(effectiveFeatures(rows, LIVE).books, false)
  assert.equal(effectiveFeatures([{ key: 'books', enabled: true, pausedReason: null }], LIVE).books, true)
})

test('a feature is on only when its dependency is on too', () => {
  // The dependency's row is enabled but paused: the dependent is off although its own row is on.
  const paused = effectiveFeatures([{ key: 'products.edit', enabled: true, pausedReason: 'PLAN' }, { key: 'pos', enabled: true }], LIVE)
  assert.equal(paused['products.edit'], false)
  assert.equal(paused.pos, false)
  // No row for the dependency, or its row switched off (an orphaned dependent).
  assert.equal(effectiveFeatures([{ key: 'pos', enabled: true }], LIVE).pos, false)
  assert.equal(effectiveFeatures([{ key: 'products.edit', enabled: false }, { key: 'stock', enabled: true }], LIVE).stock, false)
  assert.equal(effectiveFeatures([{ key: 'site.domain', enabled: true }], LIVE)['site.domain'], false)
  // With the dependency on, each is on; the order of the rows does not matter.
  const on = effectiveFeatures([{ key: 'daraz.publish', enabled: true }, { key: 'site.domain', enabled: true }, { key: 'site.subdomain', enabled: true }, { key: 'products.edit', enabled: true }], LIVE)
  assert.equal(on['daraz.publish'], true)
  assert.equal(on['site.domain'], true)
  assert.equal(on['products.autopublish'], false)
  // A dependency being off never switches off a feature that does not depend on it.
  assert.equal(effectiveFeatures([{ key: 'books', enabled: true }, { key: 'daraz.clone', enabled: true }], LIVE).books, true)
  assert.equal(effectiveFeatures([{ key: 'books', enabled: true }, { key: 'daraz.clone', enabled: true }], LIVE)['daraz.clone'], true)
})

test('switching off a key that is already off still switches off its dependents that are on', () => {
  // An orphaned state: pos is on, the product editor it needs is not.
  assert.deepEqual(planChange(new Set(['pos']), 'products.edit', false), { ok: true, writes: [{ key: 'pos', enabled: false }] })
  const r = planChange(new Set(['pos', 'stock', 'books', 'site.domain']), 'products.edit', false)
  assert.deepEqual(r.writes.map(w => w.key).sort(), ['pos', 'stock'])
  assert.ok(r.writes.every(w => w.enabled === false))
  assert.deepEqual(planChange(new Set(['site.domain']), 'site.subdomain', false), { ok: true, writes: [{ key: 'site.domain', enabled: false }] })
  // Off, with no dependent on: still nothing to write.
  assert.deepEqual(planChange(new Set(), 'products.edit', false), { ok: true, writes: [] })
  assert.deepEqual(planChange(new Set(['books', 'site.subdomain']), 'products.edit', false), { ok: true, writes: [] })
  assert.deepEqual(planChange(new Set(['products.edit']), 'pos', false), { ok: true, writes: [] })
})

const NONE = Object.fromEntries(FEATURES.map(f => [f.key, false]))

test('toolRows leaves out every key that is not built', () => {
  assert.deepEqual(toolRows(Object.fromEntries(FEATURES.map(f => [f.key, true]))).map(r => r.key), ['products.edit', 'products.autopublish'])
  assert.deepEqual(toolRows(NONE, { built: () => false }), [])
})

test('toolRows with the real flags: the product editor and publishing without review, locked while off', () => {
  assert.deepEqual(toolRows(NONE), [
    { key: 'products.edit', label: 'Product editor', forSeller: 'Create and change the products of this shop.', state: 'locked', href: '/vendor/products' },
    { key: 'products.autopublish', label: 'Publish without review', forSeller: 'Your products go live as soon as you save them.', state: 'locked', href: null },
  ])
  assert.deepEqual(toolRows({ ...NONE, 'products.edit': true }).map(r => [r.key, r.state]), [['products.edit', 'on'], ['products.autopublish', 'locked']])
})

test('toolRows: a built key that is off is one locked row, with the seller\'s words', () => {
  const rows = toolRows(NONE, { built: k => k === 'pos' })
  assert.deepEqual(rows, [{ key: 'pos', label: 'Counter sales (POS)', forSeller: 'Record sales made in person at your counter.', state: 'locked', href: null }])
})

test('toolRows: a built key that is on reads on; rows keep the order of the list', () => {
  const rows = toolRows({ ...NONE, pos: true }, { built: k => k === 'pos' || k === 'books' || k === 'daraz.clone' })
  assert.deepEqual(rows.map(r => [r.key, r.state]), [['daraz.clone', 'locked'], ['pos', 'on'], ['books', 'locked']])
  assert.deepEqual(toolRows({ ...NONE, pos: true }, { built: () => true }).map(r => r.key), FEATURES.map(f => f.key))
})

test('toolRows: a missing entry reads locked, never on', () => {
  assert.deepEqual(toolRows({}, { built: k => k === 'books' }).map(r => r.state), ['locked'])
})

// One change, start to end, on a database that only records what it is asked.
function fakeFeatureDb(stored, shop = LIVE) {
  const calls = []
  const writes = []
  return {
    calls, writes,
    lockShop: async id => { calls.push(`lock ${id}`); return shop },
    rows: async id => { calls.push(`rows ${id}`); return stored },
    write: async w => { calls.push(`write ${w.key}`); writes.push(w) },
  }
}
const NOW = new Date('2026-12-21T04:00:00.000Z')
const row = (key, enabled = true, pausedReason = null) => ({ key, enabled, pausedReason })

test('a change locks the shop before it reads the rows, and reads before it writes', async () => {
  const db = fakeFeatureDb([row('books')])
  await changeShopFeature(db, 's1', { key: 'books', enabled: false }, 'admin1', NOW)
  assert.deepEqual(db.calls, ['lock s1', 'rows s1', 'write books'])
})

test('switching off a dependency writes it and its dependents with one actor, note and time', async () => {
  const db = fakeFeatureDb([row('products.edit'), row('pos'), row('daraz.publish'), row('books'), row('stock', false)])
  const r = await changeShopFeature(db, 's1', { key: 'products.edit', enabled: false, note: '  left the plan  ' }, 'admin1', NOW)
  assert.equal(r.ok, true)
  assert.deepEqual(db.writes.map(w => w.key).sort(), ['daraz.publish', 'pos', 'products.edit'])
  for (const w of db.writes) {
    assert.deepEqual({ ...w, key: null }, { shopId: 's1', key: null, enabled: false, note: 'left the plan', actorId: 'admin1', at: NOW })
    assert.equal(w.at, NOW, 'every write of the change carries the same time')
  }
  assert.equal(r.features['products.edit'], false)
  assert.equal(r.features.pos, false)
  assert.equal(r.features['daraz.publish'], false)
  assert.equal(r.features.books, true)
})

test('a refused change writes nothing: an unbuilt key is 400, an unknown key is 400', async () => {
  for (const input of [{ key: 'pos', enabled: true }, { key: 'nope', enabled: true }, { key: 'pos', enabled: 'yes' }]) {
    const db = fakeFeatureDb([row('products.edit')])
    const r = await changeShopFeature(db, 's1', input, 'admin1', NOW)
    assert.equal(r.ok, false)
    assert.equal(r.status, 400)
    assert.equal(db.writes.length, 0)
  }
  // A non-boolean is refused for being one, even when the key is built and its dependency is on.
  const strict = fakeFeatureDb([row('products.edit')])
  const refused = await changeShopFeature(strict, 's1', { key: 'pos', enabled: 'yes' }, 'admin1', NOW, allBuilt)
  assert.equal(refused.ok, false)
  assert.equal(strict.writes.length, 0)
  assert.doesNotMatch(refused.error, /not built|needs/i)
  // A missing dependency is refused the same way once the key is built.
  const db = fakeFeatureDb([])
  const r = await changeShopFeature(db, 's1', { key: 'pos', enabled: true }, 'admin1', NOW, allBuilt)
  assert.deepEqual({ ok: r.ok, status: r.status }, { ok: false, status: 400 })
  assert.equal(db.writes.length, 0)
})

test('no such shop is 404 before anything is read or written', async () => {
  const db = fakeFeatureDb([row('books')], null)
  const r = await changeShopFeature(db, 'gone', { key: 'books', enabled: false }, 'admin1', NOW)
  assert.deepEqual(r, { ok: false, status: 404, error: 'Shop not found' })
  assert.deepEqual(db.calls, ['lock gone'])
})

test('a change that is already in place writes nothing and leaves no history', async () => {
  const db = fakeFeatureDb([row('books')])
  const r = await changeShopFeature(db, 's1', { key: 'books', enabled: true }, 'admin1', NOW)
  assert.equal(r.ok, true)
  assert.equal(db.writes.length, 0)
  assert.equal(r.features.books, true)
})

test('switching on writes one row; a paused row stays paused; a banned shop reads all off', async () => {
  const db = fakeFeatureDb([row('products.edit')])
  const r = await changeShopFeature(db, 's1', { key: 'pos', enabled: true }, 'admin1', NOW, allBuilt)
  assert.deepEqual(db.writes, [{ shopId: 's1', key: 'pos', enabled: true, note: null, actorId: 'admin1', at: NOW }])
  assert.equal(r.features.pos, true)

  const paused = fakeFeatureDb([row('products.edit', true, 'PLAN')])
  assert.equal((await changeShopFeature(paused, 's1', { key: 'pos', enabled: true }, 'admin1', NOW, allBuilt)).features.pos, false)

  const banned = fakeFeatureDb([row('books')], { status: 'ACTIVE', bannedAt: new Date() })
  const off = await changeShopFeature(banned, 's1', { key: 'daraz.clone', enabled: true }, 'admin1', NOW, allBuilt)
  assert.equal(banned.writes.length, 1)
  assert.ok(Object.values(off.features).every(v => v === false))
})

test('cleanNote: trimmed, cut to the limit, and null when nothing is left', () => {
  assert.equal(cleanNote('  paid late  '), 'paid late')
  assert.equal(cleanNote(''), null)
  assert.equal(cleanNote('   \n\t '), null)
  assert.equal(cleanNote(undefined), null)
  assert.equal(cleanNote(42), null)
  assert.equal(NOTE_MAX, 500)
  assert.equal(cleanNote('x'.repeat(600)).length, 500)
  assert.equal(cleanNote(' '.repeat(10) + 'y'.repeat(600)).length, 500)
})
