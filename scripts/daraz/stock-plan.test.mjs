// What the catalog copy writes as a vendor shop's stock: Daraz's figure, minus what was sold here and Daraz
// does not know about yet, and 0 for a product the seller marked sold out on the website. The house shop's
// statements stay as they were. Nothing here touches a network or a real database.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CONTROL_DEFAULTS } from './controls.mjs'
import { RESERVE_DAYS, RESERVED_SQL, reserve, reservedSql, vendorStockSql } from './stock-plan.mjs'
import { syncShopStock } from './catalog-lib.mjs'

globalThis.fetch = () => { throw new Error('a stock test tried to reach the network') }

const read = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
const vendorRaw = read('vendor-catalog.json').products
const houseRaw = read('catalog-raw.json').products
const NOW = new Date('2026-12-01T00:00:00Z')

const VENDOR = { shopId: 'shop-v', vendorId: 'ven-1', sellerId: 'SELLER-1', slug: 'seed-gadget-house', name: 'SEED Gadget House', isHouse: false, pricePercent: -5, catalogSync: true, houseShopId: 'shop-house' }
const HOUSE = { shopId: 'shop-house', vendorId: 'ven-p', slug: 'trendwave', name: 'TrendWave', isPlatform: true, isHouse: true, pricePercent: 0, catalogSync: true, backfilled: true }

// The selling schema is there when the check answers ok; a database where it was never pushed answers nothing.
function fakeDb({ selling = true } = {}) {
  const calls = []
  return {
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params })
      if (/to_regclass\('vendor_orders'\)/.test(sql)) return { rows: selling ? [{ ok: true }] : [{ ok: false }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
  }
}
const run = (db, shop, raw, extra = {}) =>
  syncShopStock(db, shop, { controls: CONTROL_DEFAULTS, fetchRaw: async () => raw, now: NOW, ...extra })
const stockStatements = db => db.calls.filter(c => /^\s*(WITH|UPDATE)\b/.test(c.sql))
const flat = sql => sql.replace(/\s+/g, ' ')

test("Daraz says 5 and 2 are sold here: 3", () => {
  assert.equal(reserve(5, 2), 3)
})

test('the copy never writes a negative stock', () => {
  assert.equal(reserve(1, 4), 0)
  assert.equal(reserve(0, 0), 0)
  // And in the statements themselves, product and variant alike.
  const sql = vendorStockSql('p.shop_id = $3', 3)
  for (const s of [sql.products, sql.variants]) assert.match(flat(s), /GREATEST\(0, d\.stock - COALESCE\(r[pv]\.reserved, 0\)\)/)
})

test("nothing reserved leaves Daraz's figure", () => {
  assert.equal(reserve(7, 0), 7)
  assert.equal(RESERVE_DAYS, 14)
})

test('the reserved query filters by shop, by the 14 days, by stage and by the Daraz stamp', () => {
  const sql = flat(RESERVED_SQL)
  assert.match(sql, /o\.shop_id = \$1/)
  assert.match(sql, /vo\.shop_id = \$1/)
  assert.match(sql, /JOIN vendor_orders vo ON vo\.order_id = o\.id/)
  assert.match(sql, /o\.created_at > \(now\(\) AT TIME ZONE 'UTC'\) - interval '14 days'/)
  assert.match(sql, /vo\.stage NOT IN \('CANCELLED', 'RETURNED'\)/)
  assert.match(sql, /vo\.daraz_stock_at IS NULL/)
  assert.match(sql, /SUM\(oi\.quantity\)/)
  assert.match(sql, /GROUP BY oi\.product_id, oi\.variant_id/)
  // The shop is whichever parameter the statement gives it.
  assert.match(flat(reservedSql(3)), /o\.shop_id = \$3 AND vo\.shop_id = \$3/)
})

test('a product marked sold out here is written as 0 whatever Daraz says', () => {
  const sql = vendorStockSql('p.shop_id = $3', 3)
  for (const s of [sql.products, sql.variants]) {
    assert.match(flat(s), /CASE WHEN p\.sold_out_here_at IS NOT NULL THEN 0 ELSE GREATEST\(/)
    // The reservation is inside the same statement: no read first, then a write.
    assert.ok(s.includes(reservedSql(3)), 'the reserved query is not part of the statement')
  }
})

test('a vendor shop is copied through the reserving statements, scoped to its shop', async () => {
  const db = fakeDb()
  await run(db, VENDOR, vendorRaw)
  const [products, variants] = stockStatements(db)
  assert.ok(products && variants)
  // The shop's rows the Daraz copy made: a product its seller made on the website keeps the stock typed there.
  assert.equal(products.sql, vendorStockSql("p.shop_id = $3 AND p.master = 'DARAZ'", 3).products)
  assert.equal(variants.sql, vendorStockSql("p.shop_id = $3 AND p.master = 'DARAZ'", 3).variants)
  assert.equal(products.params[2], 'shop-v')
  assert.equal(variants.params[2], 'shop-v')
  assert.ok(products.params[0].length > 0 && products.params[0].length === products.params[1].length)
  assert.ok(products.params[1].every(n => Number.isInteger(n) && n >= 0))
})

test('the house statements do not mention sold_out_here_at', async () => {
  const db = fakeDb()
  await run(db, HOUSE, houseRaw)
  const statements = stockStatements(db)
  assert.equal(statements.length, 2)
  for (const s of db.calls) {
    for (const word of ['sold_out_here_at', 'vendor_orders', 'order_items', 'GREATEST']) assert.ok(!s.sql.includes(word), `the house run reads ${word}`)
  }
  assert.match(flat(statements[0].sql), /^UPDATE products p SET stock = d\.stock, track_inventory = true, updated_at = now\(\)/)
  assert.match(flat(statements[1].sql), /^UPDATE product_variants v SET stock = d\.stock/)
  // And in the source: the house text sits in catalog-lib.mjs and names neither.
  const lib = readFileSync(new URL('./catalog-lib.mjs', import.meta.url), 'utf8')
  assert.ok(!lib.includes('sold_out_here_at'), 'catalog-lib.mjs names sold_out_here_at')
})

test("a vendor run on a database without the selling schema uses today's statements", async () => {
  const db = fakeDb({ selling: false })
  await run(db, VENDOR, vendorRaw)
  const statements = stockStatements(db)
  assert.equal(statements.length, 2)
  for (const s of statements) assert.ok(!/sold_out_here_at|vendor_orders|GREATEST/.test(s.sql))
  assert.match(flat(statements[0].sql), /SET stock = d\.stock, track_inventory = true/)
  assert.match(flat(statements[0].sql), /p\.shop_id = \$3/)
})

test('a stock-only run plans no create, update or hide', async () => {
  const db = fakeDb()
  const result = await run(db, VENDOR, vendorRaw)
  assert.equal(result.status, 'OK')
  const writes = db.calls.filter(c => !/to_regclass/.test(c.sql))
  assert.equal(writes.length, 2, writes.map(w => w.sql).join('\n---\n'))
  for (const w of writes) {
    const s = flat(w.sql)
    assert.ok(!/\b(INSERT|DELETE|BEGIN)\b/.test(s), s)
    assert.ok(!/is_active|price|name =|images|shop_id = \$1|content_hash|is_new|is_featured/.test(s), s)
    assert.match(s, /UPDATE (products|product_variants) [pv] SET stock = t\.stock/)
  }
  // No shop result: a stock-only run is not a full copy, so the "not copied for days" clock is left alone.
  assert.ok(!db.calls.some(c => /catalog_synced_at/.test(c.sql)))
})

test('a stock-only dry run writes nothing', async () => {
  const db = fakeDb()
  const result = await run(db, VENDOR, vendorRaw, { dryRun: true })
  assert.equal(db.calls.length, 0)
  assert.ok(result.lines.some(l => l.includes('(dry run)')))
})
