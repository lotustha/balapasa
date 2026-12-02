// refreshRanks against a fake database that answers by statement. Nothing here connects anywhere.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SQL, toNumber, scoreInputs, refreshRanks } from './rank-refresh-lib.mjs'
import { priceScore, ratingScore, salesScore, rankScore } from './rank.mjs'

const NOW = new Date('2026-12-01T06:00:00Z')
const DAY = 86_400_000
const epoch = date => date.getTime() / 1000
const LONG_AGO = epoch(new Date(NOW.getTime() - 400 * DAY))
const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message ?? 'value'}: ${actual} is not ${expected}`)

// ── Canned rows, as the statements name their columns ────────────────────────

// `orderable` is what the statement reads beside each product: whether a customer can order from
// its shop. The shops of these fixtures are orderable unless a test says otherwise.
const HOUSE = { owner_id: 'house', tier: 'TOP', public_since: LONG_AGO, shop_featured: false, shop_listed: true, orderable: true }
const SELLER = { owner_id: 'seller', tier: 'NEW', public_since: LONG_AGO, shop_featured: false, shop_listed: true, orderable: true }
const FEATURED = { owner_id: 'featured', tier: 'NEW', public_since: LONG_AGO, shop_featured: true, shop_listed: true, orderable: true }
const UNLISTED = { owner_id: 'unlisted', tier: 'NEW', public_since: null, shop_featured: false, shop_listed: false, orderable: true }

const product = (id, shop, over = {}) => ({
  id, shop_id: shop.owner_id, category_id: 'cat-1', daraz_category_id: '9001',
  price: 900, sale_price: null, sale_starts: null, sale_ends: null,
  stock: 4, track_inventory: true, rating: 0, review_count: 0,
  featured_by_admin: false, rank_score: 0, variants: [], ...shop, ...over,
})

const NUMERIC = ['price', 'sale_price', 'sale_starts', 'sale_ends', 'stock', 'rating', 'review_count', 'rank_score', 'public_since',
  'orders', 'product_count', 'rating_count', 'rating_avg', 'products', 'reviews']

// The three ways a driver hands a number over: as it is, as text (raw pg for bigint and numeric),
// and as BigInt or a Decimal-like object (Prisma).
const ENCODE = {
  number: v => v,
  string: v => String(v),
  prisma: v => (Number.isInteger(v) ? BigInt(v) : { toString: () => String(v), toFixed: () => String(v) }),
}
const encodeRow = (row, how) => Object.fromEntries(Object.entries(row).map(([k, v]) => {
  if (k === 'variants') return [k, v.map(x => ({ ...x, price: x.price == null ? null : (how === 'number' ? x.price : ENCODE.string(x.price)) }))]
  return [k, NUMERIC.includes(k) && v != null ? ENCODE[how](v) : v]
}))

function fakeDb({ products = [], sales = [], shops = [], settings = [], house = [{ id: 'house', backfilled: true }], stampIds = [], how = 'number', withRowCount = false } = {}) {
  const calls = []
  const answers = new Map([
    [SQL.settings, settings], [SQL.house, house], [SQL.stamp, stampIds.map(id => ({ id }))], [SQL.wouldStamp, stampIds.map(id => ({ id }))],
    [SQL.products, products], [SQL.sales, sales], [SQL.shops, shops], [SQL.writeScores, []], [SQL.writeShops, []],
  ])
  return {
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params })
      assert.ok(answers.has(sql), `a statement the test does not know: ${sql}`)
      const rows = answers.get(sql).map(r => encodeRow(r, how))
      return withRowCount ? { rows, rowCount: rows.length } : { rows }
    },
  }
}
const written = db => {
  const call = db.calls.find(c => c.sql === SQL.writeScores)
  return call ? new Map(call.params[0].map((id, i) => [id, call.params[1][i]])) : new Map()
}

// A small store: the house shop and a seller with five products each in one Daraz category, so each
// is compared with the other's five, and one product of a featured shop.
const store = () => [
  ...[500, 700, 900, 1100, 1300].map((price, i) => product(`h${i}`, HOUSE, { price, review_count: 95, rating: 5 })),
  ...[400, 600, 800, 1000, 1200].map((price, i) => product(`s${i}`, SELLER, { price })),
  product('f0', FEATURED, { price: 800 }),
  product('lonely', HOUSE, { price: 250.5, daraz_category_id: null, category_id: 'cat-2', variants: [{ price: 10, stock: 3, active: true }, { price: 1500, stock: 3, active: true }, { price: 1500, stock: 1, active: true }] }),
]
const SALES = [{ product_id: 'h0', orders: 50 }, { product_id: 's1', orders: 1 }]
const SHOPS = [
  { id: 'house', product_count: 0, rating_count: 0, rating_avg: 0, products: 6, reviews: 475, rating: 5 },
  { id: 'seller', product_count: 5, rating_count: 0, rating_avg: 0, products: 5, reviews: 0, rating: 0 },
  { id: 'featured', product_count: 0, rating_count: 0, rating_avg: 0, products: 1, reviews: 0, rating: 0 },
]

// ── The SQL, pinned at source level ──────────────────────────────────────────

test('one order of 50 units scores like one order', () => {
  assert.ok(SQL.sales.includes('COUNT(DISTINCT o.id)::int'), 'the sales statement does not count distinct orders')
  assert.ok(!SQL.sales.includes('SUM(oi.quantity)'), 'the sales statement sums units')
  assert.ok(!/quantity/i.test(SQL.sales), 'the sales statement reads the quantity')
})

test('a cancelled order does not count', () => {
  assert.ok(SQL.sales.includes(`o.status = 'DELIVERED'`), 'the sales statement is not limited to delivered orders')
  for (const status of ['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'CANCELLED']) {
    assert.ok(!SQL.sales.includes(status), `the sales statement names ${status}`)
  }
  assert.match(SQL.sales, /o\.created_at >= \$1::timestamp/, 'the 30 days are not in the statement')
})

test('every number the statements read is cast, so both drivers send the same thing', () => {
  for (const cast of ['p.price::float8', 'p.sale_price::float8', 'p.stock::int', 'p.rating::float8', 'p.review_count::int', 'p.rank_score::float8']) {
    assert.ok(SQL.products.includes(cast), `the product read does not cast ${cast}`)
  }
  assert.match(SQL.shops, /COUNT\(p\.id\)::int/)
  assert.match(SQL.shops, /SUM\(p\.review_count\), 0\)::int/)
  assert.match(SQL.shops, /::float8 AS rating\b/)
  assert.ok(SQL.products.includes('p.is_active'), 'the product read is not limited to active products')
  assert.ok(SQL.products.includes('COALESCE(p.shop_id, $1::text)'), "a product with no shop does not read the house shop's standing")
  assert.ok(!/is_featured/.test(SQL.products), "the sync's featured flag is read")
})

test('the first public moment is stamped by the rule the admin routes use', () => {
  for (const part of ['s.public_since IS NULL', 's.listed', `s.status <> 'ARCHIVED'`, `v.status = 'ACTIVE'`, '(v.is_platform OR $1::boolean)']) {
    assert.ok(SQL.stamp.includes(part), `the stamp does not test ${part}`)
    assert.ok(SQL.wouldStamp.includes(part), `the dry run's count does not test ${part}`)
  }
  assert.match(SQL.stamp, /^\s*UPDATE shops s SET public_since = \$2::timestamp/)
  assert.match(SQL.wouldStamp, /^\s*SELECT s\.id/)
})

test('importing the library connects to nothing and does not exit', () => {
  const text = readFileSync(new URL('./rank-refresh-lib.mjs', import.meta.url), 'utf8')
  assert.ok(!/^\s*await\b/m.test(text.replace(/^(export )?(async )?function[\s\S]*?^}/gm, '')), 'a top-level await')
  for (const word of ['process.exit', 'process.env', 'new pg.', "from 'pg'", 'dotenv', 'config(']) {
    assert.ok(!text.includes(word), `the library contains ${word}`)
  }
  const imports = [...text.matchAll(/^import .* from '([^']+)'/gm)].map(m => m[1])
  assert.deepEqual(imports, ['./rank.mjs'])
})

// ── Numbers from two drivers ─────────────────────────────────────────────────

test('a number arrives as a number whatever the driver sent', () => {
  assert.equal(toNumber(null), 0)
  assert.equal(toNumber(undefined), 0)
  assert.equal(toNumber(12.5), 12.5)
  assert.equal(toNumber('12.5'), 12.5)
  assert.equal(toNumber(50n), 50)
  assert.equal(toNumber({ toString: () => '4.75' }), 4.75)
  assert.equal(toNumber({ toNumber: () => 3, toString: () => 'x' }), 3)
  assert.equal(toNumber('not a number'), 0)
  // What goes wrong without it: text concatenates and a BigInt throws.
  assert.equal(1 + '50', '150')
  assert.throws(() => Math.log(1 + 50n))
})

test('the same rows as strings, as BigInt and as numbers give the same scores', async () => {
  const results = []
  for (const how of ['number', 'string', 'prisma']) {
    const db = fakeDb({ products: store(), sales: SALES, shops: SHOPS, how })
    const counts = await refreshRanks(db, { now: NOW })
    results.push({ counts, scores: [...written(db)].sort() })
  }
  assert.deepEqual(results[1], results[0])
  assert.deepEqual(results[2], results[0])
  assert.equal(results[0].counts.products, 12)
  assert.equal(results[0].counts.changed, 12)
  assert.equal(results[0].scores.length, 12)
})

test('changed is counted without a rowCount', async () => {
  const bare = fakeDb({ products: store(), sales: SALES, shops: SHOPS })
  const counts = await refreshRanks(bare, { now: NOW })
  assert.deepEqual(counts, { products: 12, changed: 12, shops: 2, stamped: 0 })
  const rich = fakeDb({ products: store(), sales: SALES, shops: SHOPS, withRowCount: true })
  assert.deepEqual(await refreshRanks(rich, { now: NOW }), counts)
})

// ── What is scored ───────────────────────────────────────────────────────────

test('each product is scored by the pure function from its own inputs', async () => {
  const db = fakeDb({ products: store(), sales: SALES, shops: SHOPS, settings: [{ key: 'FREE_DELIVERY_THRESHOLD', value: '5000' }] })
  await refreshRanks(db, { now: NOW })
  const scores = written(db)
  const base = { publicSince: new Date(LONG_AGO * 1000), productFeatured: false, shopFeatured: false }
  // h0: 500 + 100 delivery against the seller's median (800 + 100), 50 delivered orders, 5 stars from 95.
  near(scores.get('h0'), rankScore({ ...base, price: priceScore(600, 900), sales: salesScore(50), rating: ratingScore(5, 95), tier: 'TOP' }, NOW), 'h0')
  // s1: 600 + 100 against the others' median (the house shop's five and the featured shop's one: 850 + 100), one delivered order.
  near(scores.get('s1'), rankScore({ ...base, price: priceScore(700, 950), sales: salesScore(1), rating: ratingScore(0, 0), tier: 'NEW' }, NOW), 's1')
  // lonely: alone in its group, so no comparison; its bait variant changes nothing.
  near(scores.get('lonely'), rankScore({ ...base, price: 0.5, sales: 0, rating: ratingScore(0, 0), tier: 'TOP' }, NOW), 'lonely')
  assert.deepEqual(db.calls.find(c => c.sql === SQL.sales).params, ['2026-11-01T06:00:00.000'])
})

test("a featured shop's product scores 5 above an equal product of a shop that is not", async () => {
  // Each is measured against the house shop's five and the other one, at the same price.
  const house = [500, 700, 900, 1100, 1300].map((price, i) => product(`h${i}`, HOUSE, { price }))
  const db = fakeDb({ products: [...house, product('featured', FEATURED, { price: 800 }), product('plain', SELLER, { price: 800 })], shops: [] })
  await refreshRanks(db, { now: NOW })
  const scores = written(db)
  near(scores.get('featured') - scores.get('plain'), 5)
})

test('a product flagged by the morning sync gets no featured lift', () => {
  const flagged = scoreInputs({ ...product('x', HOUSE), is_featured: true, isFeatured: true, featured_by_admin: false, featuredByAdmin: false })
  assert.equal(flagged.productFeatured, false)
  assert.equal(scoreInputs({ ...product('x', HOUSE), is_featured: false, featured_by_admin: true }).productFeatured, true)
  assert.equal(scoreInputs({ ...product('x', FEATURED) }).shopFeatured, true)
  assert.equal(scoreInputs({ ...product('x', HOUSE) }).tier, 'TOP')
  assert.equal(scoreInputs({ ...product('x', HOUSE) }).publicSince.getTime(), LONG_AGO * 1000)
  assert.equal(scoreInputs({ ...product('x', UNLISTED) }).publicSince, null)
})

test('the featured switch of the admin is worth ten points through a refresh', async () => {
  const db = fakeDb({ products: [product('plain', HOUSE), product('picked', HOUSE, { featured_by_admin: true })], shops: [] })
  await refreshRanks(db, { now: NOW })
  near(written(db).get('picked') - written(db).get('plain'), 10)
})

test('only the products of listed shops are something to be compared with', async () => {
  const hidden = [300, 310, 320, 330, 340].map((price, i) => product(`u${i}`, UNLISTED, { price }))
  const house = product('h', HOUSE, { price: 900 })
  const db = fakeDb({ products: [house, ...hidden], shops: [] })
  await refreshRanks(db, { now: NOW })
  near(written(db).get('h'), rankScore({ price: 0.5, sales: 0, rating: 0.7, tier: 'TOP', publicSince: null, productFeatured: false, shopFeatured: false }, NOW))
})

test('a price nobody can pay buys no price score', async () => {
  // A seller whose products cannot be ordered yet halves every price with the panel's price rule.
  const CLOSED = { ...SELLER, owner_id: 'vendor', orderable: false }
  const house = [1500, 1500, 1500, 1500, 1500].map((price, i) => product(`h${i}`, HOUSE, { price }))
  const rival = [1500, 1500, 1500, 1500, 1500].map((price, i) => product(`s${i}`, SELLER, { price }))
  const base = { sales: 0, rating: 0.7, publicSince: new Date(LONG_AGO * 1000), productFeatured: false, shopFeatured: false }
  const scoresWith = async price => {
    const fake = [0, 1, 2, 3, 4, 5].map(i => product(`v${i}`, CLOSED, { price }))
    const db = fakeDb({ products: [...house, ...rival, ...fake], shops: [] })
    await refreshRanks(db, { now: NOW })
    return written(db)
  }
  const half = await scoresWith(750)
  // The seller's own products: the neutral 0.5, at half price as at the honest price.
  near(half.get('v0'), rankScore({ ...base, price: 0.5, tier: 'NEW' }, NOW), 'the half-price product')
  near((await scoresWith(1500)).get('v0'), half.get('v0'), 'the same product at the honest price')
  // And the prices nobody can pay are not in the median the binding prices are measured against:
  // the house shop still sits at the median of the orderable rival (1600 landed against 1600).
  near(half.get('h0'), rankScore({ ...base, price: 0.5, tier: 'TOP' }, NOW), 'the house product')
  near(half.get('s0'), rankScore({ ...base, price: 0.5, tier: 'NEW' }, NOW), 'the orderable rival')
})

test('whether a shop can be ordered from is read by the rule of the order gate', () => {
  // orderBlock (src/lib/catalog/shop-state.ts): only the platform's shops in this piece.
  assert.ok(SQL.products.includes('COALESCE(vn.is_platform, false) AS orderable'), 'the product read does not say whether the shop can be ordered from')
  assert.ok(SQL.products.includes('LEFT JOIN vendors vn ON vn.id = s.vendor_id'), "the product read does not join the shop's vendor")
})

test('a shop stamped in this run gets its new-shop lift in this run', async () => {
  const fresh = { ...SELLER, owner_id: 'fresh', public_since: null }
  for (const dryRun of [false, true]) {
    const db = fakeDb({ products: [product('n', fresh)], shops: [], stampIds: ['fresh'] })
    const counts = await refreshRanks(db, { now: NOW, dryRun })
    assert.equal(counts.stamped, 1)
    if (!dryRun) near(written(db).get('n'), rankScore({ price: 0.5, sales: 0, rating: 0.7, tier: 'NEW', publicSince: NOW, productFeatured: false, shopFeatured: false }, NOW))
  }
})

test('on a database with no house shop a product without a shop is scored as the house shop would be', async () => {
  const orphan = { ...product('o', HOUSE), shop_id: null, owner_id: null, tier: null, public_since: null, shop_featured: null, shop_listed: null }
  const db = fakeDb({ products: [orphan], shops: [], house: [] })
  await refreshRanks(db, { now: NOW })
  near(written(db).get('o'), rankScore({ price: 0.5, sales: 0, rating: 0.7, tier: 'TOP', publicSince: null, productFeatured: false, shopFeatured: false }, NOW))
  assert.deepEqual(db.calls.find(c => c.sql === SQL.products).params, [null])
})

// ── What is written ──────────────────────────────────────────────────────────

test('a score that moved by a hundredth or less is not written again', async () => {
  const first = fakeDb({ products: store(), sales: SALES, shops: SHOPS })
  await refreshRanks(first, { now: NOW })
  const scores = written(first)
  const stored = store().map(p => ({ ...p, rank_score: scores.get(p.id) + (p.id === 'h1' ? 0.009 : 0) }))
  stored.find(p => p.id === 's0').rank_score += 0.02
  const second = fakeDb({ products: stored, sales: SALES, shops: SHOPS.map(s => ({ ...s, product_count: s.products, rating_count: s.reviews, rating_avg: s.rating })) })
  const counts = await refreshRanks(second, { now: NOW })
  assert.deepEqual(counts, { products: 12, changed: 1, shops: 0, stamped: 0 })
  assert.deepEqual([...written(second).keys()], ['s0'])
  assert.ok(!second.calls.some(c => c.sql === SQL.writeShops), 'shop figures were written though none moved')
})

test("each shop's product count and review-weighted rating are written when they moved", async () => {
  const db = fakeDb({ products: store(), sales: SALES, shops: SHOPS })
  await refreshRanks(db, { now: NOW })
  const call = db.calls.find(c => c.sql === SQL.writeShops)
  // The seller's stored figures were already right, so it is left alone.
  assert.deepEqual(call.params, [['house', 'featured'], [6, 1], [475, 0], [5, 0]])
  assert.match(SQL.writeShops, /SET product_count = d\.products, rating_count = d\.reviews, rating_avg = d\.rating/)
})

test('a dry run reads and counts and writes nothing', async () => {
  const db = fakeDb({ products: store(), sales: SALES, shops: SHOPS, stampIds: ['seller'] })
  const counts = await refreshRanks(db, { now: NOW, dryRun: true })
  assert.deepEqual(counts, { products: 12, changed: 12, shops: 2, stamped: 1 })
  for (const c of db.calls) assert.match(c.sql, /^\s*SELECT\b/, `a dry run sent: ${c.sql}`)
})

test('nothing to write sends no write', async () => {
  const db = fakeDb({ products: [], shops: [] })
  assert.deepEqual(await refreshRanks(db, { now: NOW }), { products: 0, changed: 0, shops: 0, stamped: 0 })
  assert.ok(!db.calls.some(c => c.sql === SQL.writeScores || c.sql === SQL.writeShops))
})

test('the switch counts for the stamp only on a backfilled database', async () => {
  const on = [{ key: 'VENDOR_LISTINGS_LIVE', value: 'true' }]
  const liveOf = db => db.calls.find(c => c.sql === SQL.stamp).params
  const live = fakeDb({ settings: on }); await refreshRanks(live, { now: NOW })
  assert.deepEqual(liveOf(live), [true, '2026-12-01T06:00:00.000'])
  const legacy = fakeDb({ settings: on, house: [{ id: 'house', backfilled: false }] }); await refreshRanks(legacy, { now: NOW })
  assert.equal(liveOf(legacy)[0], false)
  const none = fakeDb({ settings: on, house: [] }); await refreshRanks(none, { now: NOW })
  assert.equal(liveOf(none)[0], false)
  const off = fakeDb({ settings: [{ key: 'VENDOR_LISTINGS_LIVE', value: 'yes' }] }); await refreshRanks(off, { now: NOW })
  assert.equal(liveOf(off)[0], false)
})

test('the delivery numbers come from settings, with 100 and 5000 when they are not set', async () => {
  // 4950 is under a threshold of 5000 (plus the charge) and over one of 4000 (free).
  const others = [4950, 4950, 4950, 4950, 4950].map((price, i) => product(`s${i}`, SELLER, { price }))
  const mine = product('h', HOUSE, { price: 4950 })
  const run = async settings => {
    const db = fakeDb({ products: [mine, ...others], shops: [], settings })
    await refreshRanks(db, { now: NOW })
    return db
  }
  // Defaults: everyone lands at 5050; a charge of 300 moves everyone alike; equal landed prices score 0.5 either way.
  near(written(await run([])).get('h'), rankScore({ price: 0.5, sales: 0, rating: 0.7, tier: 'TOP', publicSince: new Date(LONG_AGO * 1000) }, NOW))
  const cheap = product('c', HOUSE, { price: 3000 })
  const score = async settings => {
    const db = fakeDb({ products: [cheap, ...others], shops: [], settings })
    await refreshRanks(db, { now: NOW })
    return written(db).get('c')
  }
  const at = (fee, median) => rankScore({ price: priceScore(3000 + fee, median), sales: 0, rating: 0.7, tier: 'TOP', publicSince: new Date(LONG_AGO * 1000) }, NOW)
  near(await score([]), at(100, 5050))
  near(await score([{ key: 'RANK_STANDARD_DELIVERY', value: '2000' }]), at(2000, 6950))
  near(await score([{ key: 'FREE_DELIVERY_THRESHOLD', value: '4000' }]), at(100, 4950))
  near(await score([{ key: 'RANK_STANDARD_DELIVERY', value: 'abc' }, { key: 'FREE_DELIVERY_THRESHOLD', value: '' }]), at(100, 5050), 'unreadable settings fall back')
})

// ── Who calls it ─────────────────────────────────────────────────────────────

const repo = new URL('../../', import.meta.url)
const file = name => readFileSync(new URL(name, repo), 'utf8').replace(/\r\n/g, '\n')

test('both catalog jobs refresh the scores after a real run, and a failure there is only logged', () => {
  for (const name of ['scripts/daraz/daily-sync.mjs', 'scripts/daraz/catalog-sync.mjs']) {
    const text = file(name)
    assert.ok(text.includes(`import { refreshRanks } from '../catalog/rank-refresh-lib.mjs'`), `${name} does not import the library`)
    const call = text.match(/\nif \(copied( > 0)?\) \{\n  try \{ await refreshRanks\(db\) \} catch \(err\) \{ console\.error\(`rank refresh failed: \$\{err\.message\}`\) \}\n\}\n/)
    assert.ok(call, `${name} does not refresh inside its own try`)
    assert.ok(call.index > text.lastIndexOf('recordRun('), `${name} refreshes before the run is recorded`)
    assert.ok(call.index < text.lastIndexOf('await db.end()'), `${name} refreshes after the connection is closed`)
    assert.equal(text.split('refreshRanks(').length, 2, `${name} calls the refresh more than once`)
    // Only a run that wrote sets the flag.
    assert.match(text, /copied = !DRY_RUN|if \(!DRY_RUN\) \{\n\s+await recordRun\([^\n]*\n\s+copied\+\+/, `${name} refreshes after a dry run`)
  }
})

test('the routes refresh through the library, never through the script that exits', () => {
  const admin = file('src/lib/catalog/admin.ts')
  assert.ok(admin.includes(`from '../../../scripts/catalog/rank-refresh-lib.mjs'`))
  assert.match(admin, /try \{\n    await refreshRanks\(prismaDb\)\n  \} catch \(err\) \{\n    console\.error\(/, 'a failed refresh would fail the route')
  assert.equal(file('src/app/api/products/[id]/route.ts').split('await refreshRanksQuietly()').length, 3, 'both featured branches refresh')
  const entry = file('scripts/catalog/rank-refresh.mjs')
  assert.ok(entry.includes('process.exit('), 'the entry script no longer exits: this test guards nothing')
  for (const name of ['src/lib/catalog/admin.ts', 'src/lib/pg-adapter.ts', 'src/app/api/products/[id]/route.ts', 'src/app/api/admin/vendors/[id]/route.ts',
    'scripts/daraz/daily-sync.mjs', 'scripts/daraz/catalog-sync.mjs', 'scripts/catalog/rank-refresh-lib.mjs']) {
    assert.ok(!/rank-refresh\.mjs['"]/.test(file(name)), `${name} imports the entry script`)
  }
})

test('a banned shop counts no products while banned, and gets its count back with the lift', () => {
  // Admin blacklist: the shop ban hides every product of the shop, so its public product count drops to 0;
  // the next run after the lift counts them again. The products' own rows are not touched.
  assert.match(SQL.shops, /COALESCE\(p\.shop_id, \$1::text\) = s\.id AND s\.banned_at IS NULL\n/)
})
