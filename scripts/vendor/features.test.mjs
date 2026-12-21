import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { shopFeatureOn, JOB_FEATURE_KEYS, JOB_FEATURE_DEPENDS_ON, neededKeys } from './features.mjs'

/** A db that records every statement and answers the given rows. */
function fakeDb(rows) {
  const calls = []
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return { rows } } }
}

test('no row is off, one row is on', async () => {
  assert.equal(await shopFeatureOn(fakeDb([]), 's1', 'daraz.clone'), false)
  assert.equal(await shopFeatureOn(fakeDb([{ '?column?': 1 }]), 's1', 'daraz.clone'), true)
})

test('one query, with the shop and the keys as parameters', async () => {
  const db = fakeDb([])
  await shopFeatureOn(db, 's1', 'daraz.clone')
  assert.equal(db.calls.length, 1)
  assert.deepEqual(db.calls[0].params, ['s1', ['daraz.clone']])
  assert.doesNotMatch(db.calls[0].sql, /s1|daraz\.|products\./)
})

test('a key with a dependency asks for the dependency too, in the same query', async () => {
  const db = fakeDb([])
  await shopFeatureOn(db, 's1', 'daraz.publish')
  assert.equal(db.calls.length, 1)
  assert.deepEqual(db.calls[0].params, ['s1', ['daraz.publish', 'products.edit']])
  assert.doesNotMatch(db.calls[0].sql, /s1|daraz\.|products\./)
})

test('neededKeys: the key, then every feature it depends on', () => {
  assert.deepEqual(neededKeys('daraz.clone'), ['daraz.clone'])
  assert.deepEqual(neededKeys('daraz.publish'), ['daraz.publish', 'products.edit'])
  assert.throws(() => neededKeys('pos'), /pos/)
})

test('the statement holds every condition of effectiveFeatures', async () => {
  const db = fakeDb([])
  await shopFeatureOn(db, 's1', 'daraz.clone')
  const sql = db.calls[0].sql.replace(/\s+/g, ' ')
  assert.match(sql, /FROM shops s WHERE s\.id = \$1/)
  assert.match(sql, /s\.banned_at IS NULL/)
  assert.match(sql, /s\.status <> 'ARCHIVED'/)
  assert.match(sql, /FROM shop_features f WHERE f\.shop_id = s\.id/)
  assert.match(sql, /f\.key = ANY\(\$2::text\[\]\)/)
  assert.match(sql, /f\.enabled(?! IS)/)
  assert.match(sql, /f\.paused_reason IS NULL/)
  assert.doesNotMatch(sql, /\bOR\b/i) // every condition is required
})

test('the statement needs every asked key to have a usable row, not just one of them', async () => {
  const db = fakeDb([])
  await shopFeatureOn(db, 's1', 'daraz.publish')
  const sql = db.calls[0].sql.replace(/\s+/g, ' ')
  // The count of usable rows among the asked keys must equal the number of keys asked.
  assert.match(sql, /\(SELECT count\(\*\) FROM shop_features f WHERE [^)]*f\.key = ANY\(\$2::text\[\]\)[^)]*\) = cardinality\(\$2::text\[\]\)/)
})

test('a key no job checks is refused before the database is asked', async () => {
  const db = fakeDb([{ '?column?': 1 }])
  await assert.rejects(() => shopFeatureOn(db, 's1', 'daraz.clon'), /daraz\.clon/)
  await assert.rejects(() => shopFeatureOn(db, 's1', undefined))
  await assert.rejects(() => shopFeatureOn(db, '', 'daraz.clone'), /shop/)
  assert.equal(db.calls.length, 0)
})

// The jobs cannot import the .ts list, so their keys are held equal to it here: a key renamed or
// removed in src/lib/vendor/features.ts fails this test instead of leaving a job checking nothing.
test('agreement: every job key is a key in src/lib/vendor/features.ts', () => {
  const source = readFileSync(fileURLToPath(new URL('../../src/lib/vendor/features.ts', import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
  const list = source.slice(source.indexOf('export const FEATURES'))
  const keys = new Set([...list.matchAll(/^\s*key: '([^']+)'/gm)].map(m => m[1]))
  assert.ok(keys.size >= JOB_FEATURE_KEYS.length && keys.has('products.edit'), 'the feature list was not read')
  assert.ok(JOB_FEATURE_KEYS.length > 0)
  assert.equal(new Set(JOB_FEATURE_KEYS).size, JOB_FEATURE_KEYS.length)
  for (const key of JOB_FEATURE_KEYS) assert.ok(keys.has(key), `${key} is not a feature key`)
  assert.deepEqual([...JOB_FEATURE_KEYS], ['daraz.clone', 'daraz.publish'])
})

// The same for the dependencies: effectiveFeatures() counts a feature as on only with its dependency
// on, so the jobs' copy of "what depends on what" must say what the list says, for every job key and
// for every feature one of them leans on.
test('agreement: the jobs\' dependencies are those of src/lib/vendor/features.ts', () => {
  const source = readFileSync(fileURLToPath(new URL('../../src/lib/vendor/features.ts', import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
  const list = source.slice(source.indexOf('export const FEATURES'), source.indexOf('\n]'))
  const dependsOn = new Map()
  for (const entry of list.split(/\n  \{\n/).slice(1)) {
    const key = /^\s*key: '([^']+)'/m.exec(entry)?.[1]
    const dep = /\bdependsOn: (?:'([^']+)'|null)/.exec(entry)
    assert.ok(key && dep, 'an entry of the feature list was not read')
    dependsOn.set(key, dep[1] ?? null)
  }
  assert.ok(dependsOn.size >= Object.keys(JOB_FEATURE_DEPENDS_ON).length, 'the feature list was not read')
  assert.equal(dependsOn.get('daraz.publish'), 'products.edit')

  for (const key of JOB_FEATURE_KEYS) assert.ok(key in JOB_FEATURE_DEPENDS_ON, `${key} has no dependency entry`)
  for (const [key, dep] of Object.entries(JOB_FEATURE_DEPENDS_ON)) {
    assert.ok(dependsOn.has(key), `${key} is not a feature key`)
    assert.equal(dep, dependsOn.get(key), `${key} depends on something else in features.ts`)
    if (dep !== null) assert.ok(dep in JOB_FEATURE_DEPENDS_ON, `${dep} has no dependency entry`)
  }
  for (const key of JOB_FEATURE_KEYS) {
    const chain = []
    for (let at = key; at; at = dependsOn.get(at)) chain.push(at)
    assert.deepEqual(neededKeys(key), chain)
  }
})
