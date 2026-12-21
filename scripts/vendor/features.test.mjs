import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { shopFeatureOn, JOB_FEATURE_KEYS } from './features.mjs'

/** A db that records every statement and answers the given rows. */
function fakeDb(rows) {
  const calls = []
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return { rows } } }
}

test('no row is off, one row is on', async () => {
  assert.equal(await shopFeatureOn(fakeDb([]), 's1', 'daraz.clone'), false)
  assert.equal(await shopFeatureOn(fakeDb([{ '?column?': 1 }]), 's1', 'daraz.clone'), true)
})

test('one query, with the shop and the key as parameters', async () => {
  const db = fakeDb([])
  await shopFeatureOn(db, 's1', 'daraz.publish')
  assert.equal(db.calls.length, 1)
  assert.deepEqual(db.calls[0].params, ['s1', 'daraz.publish'])
  assert.doesNotMatch(db.calls[0].sql, /s1|daraz\.publish/)
})

test('the statement holds every condition of effectiveFeatures', async () => {
  const db = fakeDb([])
  await shopFeatureOn(db, 's1', 'daraz.clone')
  const sql = db.calls[0].sql.replace(/\s+/g, ' ')
  assert.match(sql, /FROM shop_features f JOIN shops s ON s\.id = f\.shop_id/)
  assert.match(sql, /f\.shop_id = \$1/)
  assert.match(sql, /f\.key = \$2/)
  assert.match(sql, /f\.enabled(?! IS)/)
  assert.match(sql, /f\.paused_reason IS NULL/)
  assert.match(sql, /s\.banned_at IS NULL/)
  assert.match(sql, /s\.status <> 'ARCHIVED'/)
  assert.doesNotMatch(sql, /\bOR\b/i) // every condition is required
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
  const source = readFileSync(fileURLToPath(new URL('../../src/lib/vendor/features.ts', import.meta.url)), 'utf8')
  const list = source.slice(source.indexOf('export const FEATURES'))
  const keys = new Set([...list.matchAll(/^\s*key: '([^']+)'/gm)].map(m => m[1]))
  assert.equal(keys.size, 9, 'the feature list was not read')
  assert.ok(JOB_FEATURE_KEYS.length > 0)
  assert.equal(new Set(JOB_FEATURE_KEYS).size, JOB_FEATURE_KEYS.length)
  for (const key of JOB_FEATURE_KEYS) assert.ok(keys.has(key), `${key} is not a feature key`)
  assert.deepEqual([...JOB_FEATURE_KEYS], ['daraz.clone', 'daraz.publish'])
})
