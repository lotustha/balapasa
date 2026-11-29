import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { COUNT_SQL, HIDE_SQL, runRefusal, hideVendorProducts } from './hide-vendor-products.mjs'

const flat = sql => sql.replace(/\s+/g, ' ').trim()

/** A database that answers the count with `active` and the update with `updated` rows. */
function fakeDb({ active = 0, updated = active } = {}) {
  const calls = []
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql: flat(sql), params })
      if (/^SELECT/i.test(flat(sql))) return { rows: [{ n: String(active) }], rowCount: 1 }
      return { rows: [], rowCount: updated }
    },
  }
}

test('the count is the plan\'s: active products of shops whose vendor is not the platform', () => {
  assert.equal(flat(COUNT_SQL),
    'SELECT count(*) AS n FROM products p JOIN shops s ON s.id = p.shop_id JOIN vendors v ON v.id = s.vendor_id WHERE NOT v.is_platform AND p.is_active')
})

test('the update hides only active products of non-platform shops, and touches nothing else on the row', () => {
  const sql = flat(HIDE_SQL)
  assert.match(sql, /^UPDATE products SET is_active = false, updated_at = now\(\) WHERE shop_id IN \(/)
  assert.match(sql, /SELECT s\.id FROM shops s JOIN vendors v ON v\.id = s\.vendor_id WHERE NOT v\.is_platform\)/)
  assert.match(sql, /\) AND is_active$/)
  // A product with no shop is the house shop's: `shop_id IN (...)` can never match a null, and there is no OR to widen it.
  assert.ok(!/\bOR\b/i.test(sql))
  assert.ok(!/DELETE|stock|price|sku/i.test(sql))
})

test('a dry run counts and writes nothing', async () => {
  const db = fakeDb({ active: 7 })
  assert.deepEqual(await hideVendorProducts(db, { dryRun: true }), { found: 7, hidden: 0 })
  assert.equal(db.calls.length, 1)
  assert.match(db.calls[0].sql, /^SELECT/)
})

test('a real run counts, hides, and reports what the update changed', async () => {
  const db = fakeDb({ active: 7 })
  assert.deepEqual(await hideVendorProducts(db, { dryRun: false }), { found: 7, hidden: 7 })
  assert.deepEqual(db.calls.map(c => c.sql), [flat(COUNT_SQL), flat(HIDE_SQL)])
})

test('with nothing to hide the update is still harmless and reports 0', async () => {
  const db = fakeDb({ active: 0 })
  assert.deepEqual(await hideVendorProducts(db, { dryRun: false }), { found: 0, hidden: 0 })
})

test('on a developer machine with a local database it runs without --production', () => {
  assert.equal(runRefusal({ notLocal: null, production: false }), null)
  assert.equal(runRefusal({ notLocal: null, production: true }), null)
})

test('anywhere else it refuses without --production and says why', () => {
  assert.equal(runRefusal({ notLocal: 'this checkout is under /www/', production: false }),
    'refusing: this is not a developer machine on a local database (this checkout is under /www/). Pass --production to run it here.')
  assert.equal(runRefusal({ notLocal: 'this checkout is under /www/', production: true }), null)
})

test('the script is read-only towards Daraz and sends no message', () => {
  const source = fs.readFileSync(new URL('./hide-vendor-products.mjs', import.meta.url), 'utf8')
  for (const word of ['api.mjs', 'tokens.mjs', 'notify', 'fetch(', 'darazPost']) assert.ok(!source.includes(word), word)
})

test('importing the script connects to nothing', () => {
  // Reaching this line is the proof: the import at the top of this file would have needed a database.
  assert.equal(typeof hideVendorProducts, 'function')
})
