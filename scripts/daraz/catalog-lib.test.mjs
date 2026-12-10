// syncShopCatalog against a recording fake database and invented Daraz catalogs. Nothing here
// touches a network or a real database: fetch is replaced by a function that throws, and both
// Daraz reads are handed in as functions that return the fixture files.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CONTROL_DEFAULTS } from './controls.mjs'
import { contentHash, mapShop } from './catalog-rules.mjs'
import { NO_HOUSE_SHOP } from './connections.mjs'
import { syncShopCatalog, syncShopStock, withShopLock, claimUnowned, fixtureReads, notCopyable } from './catalog-lib.mjs'

let fetchCalls = 0
globalThis.fetch = () => { fetchCalls++; throw new Error('a catalog test tried to reach the network') }

const NOW = new Date('2026-12-01T00:00:00Z')
const fixturePath = name => new URL(`./fixtures/${name}`, import.meta.url)
const read = name => JSON.parse(readFileSync(fixturePath(name), 'utf8'))
const clone = value => JSON.parse(JSON.stringify(value))

const vendorRaw = read('vendor-catalog.json').products
const houseRaw = read('catalog-raw.json').products
const houseSite = read('site-existing.json')
const golden = read('house-golden.json')

const VENDOR = { shopId: 'shop-v', vendorId: 'ven-1', sellerId: 'SELLER-1', slug: 'seed-gadget-house', name: 'SEED Gadget House', isHouse: false, pricePercent: -5, catalogSync: true, houseShopId: 'shop-house' }
const HOUSE = { shopId: 'shop-house', vendorId: 'ven-p', slug: 'trendwave', name: 'TrendWave', isPlatform: true, isHouse: true, pricePercent: 0, catalogSync: true, backfilled: true }

// Positions in insertProduct's parameters (store.mjs).
const P = { name: 1, description: 3, price: 4, stock: 8, supplier: 11, sku: 13, shop: 19, item: 20, category: 21, hash: 22 }

// ── The fake database ────────────────────────────────────────────────────────

const BASE = [
  [/SELECT id FROM categories WHERE slug/, () => [{ id: 'cat-1' }]],
  [/INSERT INTO categories/, () => [{ id: 'cat-new' }]],
  [/INSERT INTO suppliers/, () => [{ id: 'sup-1' }]],
]

function fakeDb(handlers = []) {
  const calls = []
  return {
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params })
      for (const [re, answer] of [...handlers, ...BASE]) {
        if (!re.test(sql)) continue
        const rows = answer(sql, params, calls)
        return { rows, rowCount: rows.length }
      }
      return { rows: [], rowCount: 0 }
    },
  }
}

const IS = {
  owners: sql => /LEFT JOIN daraz_connections/.test(sql),
  existingProducts: sql => /^\s*SELECT id, sku, name, price/.test(sql),
  existingVariants: sql => /^\s*SELECT v\.id, v\.product_id/.test(sql),
  flags: sql => /view_count AS/.test(sql),
  write: sql => /^\s*(INSERT|UPDATE|DELETE|BEGIN|COMMIT)\b/.test(sql),
  onProducts: sql => /\b(products|product_variants)\b/.test(sql),
  // applyBlocks (blocks.mjs) names the rows just inserted by id: p.id = ANY($1::text[]).
  byRow: sql => /WHERE id = \$|product_id = \$|AND p\.id = ANY\(\$1::text\[\]\)$/.test(sql),
  insertProduct: sql => /^\s*INSERT INTO products\b/.test(sql),
  move: sql => /UPDATE products SET shop_id[\s\S]*WHERE id = \$/.test(sql),
}
const pick = (db, is) => db.calls.filter(c => is(c.sql))
const inserts = db => pick(db, IS.insertProduct)

let pathReads = 0
const fetchPaths = async () => { pathReads++; return new Map([['991001', ['Home & Kitchen', 'Kitchen & Dining']], ['990001', ['Home & Kitchen']]]) }

const run = (db, shop, over = {}) => syncShopCatalog(db, shop, {
  controls: CONTROL_DEFAULTS, dryRun: false, applyHeld: false, now: NOW, fetchPaths,
  fetchRaw: async () => (shop.isHouse ? houseRaw : vendorRaw), ...over,
})

const siteRow = (n, over = {}) => ({
  id: `site-v${n}`, sku: `DZ-99100009${String(n).padStart(2, '0')}`, name: `Old product ${n}`, price: 100, salePrice: null,
  salePriceExpiresAt: null, isActive: true, contentHash: null, ...over,
})
const existing = rows => [[/^\s*SELECT id, sku, name, price/, () => rows]]

// ── A vendor shop ────────────────────────────────────────────────────────────

test('a vendor run never reads or writes a product without naming the shop or the row', async () => {
  const db = fakeDb()
  const out = await run(db, VENDOR)
  assert.equal(out.status, 'OK')
  const touching = db.calls.filter(c => IS.onProducts(c.sql) && !IS.owners(c.sql))
  assert.ok(touching.length > 20)
  for (const c of touching) assert.ok(c.sql.includes('shop_id') || IS.byRow(c.sql), `no shop and no row: ${c.sql}`)
  // The owners lookup is the one statement that must see other shops, and there are exactly two of them.
  assert.equal(pick(db, IS.owners).length, 2)
  // Every statement that names the shop names this one.
  for (const c of touching.filter(c => /shop_id = \$/.test(c.sql))) assert.ok(c.params.includes('shop-v'), c.sql)
  for (const c of touching) assert.ok(!c.sql.includes('DZ-%'), `a vendor statement tests the prefix: ${c.sql}`)
})

test('a vendor run creates every product under its shop at the shop\'s price, with Daraz\'s ids and the content hash', async () => {
  const db = fakeDb()
  const out = await run(db, VENDOR)
  const made = inserts(db)
  assert.equal(made.length, 12)
  assert.ok(made.every(c => c.params[P.shop] === 'shop-v'))
  const board = made.find(c => c.params[P.name] === 'Bamboo Cutting Board')
  assert.equal(board.params[P.price], 903) // 950 less 5%, a whole rupee
  assert.equal(board.params[P.item], '9910000001')
  assert.equal(board.params[P.category], '991001')
  const mapped = mapShop(vendorRaw, VENDOR, NOW)
  for (const c of made) {
    const m = mapped.find(x => x.sku === c.params[P.sku])
    assert.equal(c.params[P.hash], contentHash(m), 'the stored hash is of the text as Daraz sent it')
  }
  assert.match(out.lines[0], /^Daraz catalog seed-gadget-house /)
  assert.match(out.lines[1], /^Daraz: 12 sellable products \| site: 0 active$/)
  assert.equal(out.changed, 12)
  // The result is written on the shop row.
  const result = db.calls.find(c => /UPDATE shops SET catalog_synced_at/.test(c.sql))
  assert.deepEqual([result.params[0], result.params[1]], ['shop-v', 'OK'])
})

test('a vendor run stores no supplier', async () => {
  const db = fakeDb()
  await run(db, VENDOR)
  assert.equal(db.calls.filter(c => /suppliers/.test(c.sql)).length, 0)
  assert.ok(inserts(db).every(c => c.params[P.supplier] === null))
})

test('a vendor run stores cleaned descriptions', async () => {
  assert.ok(vendorRaw.some(p => /<script/.test(JSON.stringify(p)) && /onclick/.test(JSON.stringify(p))), 'the fixture lost its script')
  const db = fakeDb([...existing([siteRow(1, { sku: 'DZ-9910000008', name: 'Phone Stand', contentHash: 'stale' })])])
  await run(db, VENDOR)
  for (const c of db.calls) {
    for (const p of c.params) assert.ok(!/<script|onclick/i.test(JSON.stringify(p) ?? ''), `uncleaned text in: ${c.sql}`)
  }
})

test('a vendor run keeps "Base : A" and "Base : B" as two products', async () => {
  const db = fakeDb()
  await run(db, VENDOR)
  const mugs = inserts(db).filter(c => c.params[P.name].startsWith('Travel Mug : '))
  assert.deepEqual(mugs.map(c => c.params[P.sku]).sort(), ['DZ-9910000004', 'DZ-9910000005'])
})

test('a dry run records no INSERT, UPDATE or DELETE', async () => {
  for (const shop of [VENDOR, HOUSE, NO_HOUSE_SHOP]) {
    const db = fakeDb()
    const out = await run(db, shop, { dryRun: true })
    assert.deepEqual(pick(db, IS.write).map(c => c.sql), [])
    assert.match(out.lines[0], /\(dry run\)/)
  }
})

test('a vendor product with a price of 0 or a fractional stock is not inserted and is named', async () => {
  const raw = clone(vendorRaw)
  raw[0].skus[0].quantity = 2.5          // Bamboo Cutting Board
  raw[2].images = [null]                 // Silicone Spatula
  const db = fakeDb()
  const out = await run(db, VENDOR, { fetchRaw: async () => raw })
  const made = inserts(db).map(c => c.params[P.name])
  assert.equal(made.length, 10)
  assert.ok(!made.includes('Bamboo Cutting Board') && !made.includes('Silicone Spatula'))
  assert.ok(out.lines.includes('  NOT COPIED  Bamboo Cutting Board: bad price, stock or picture'), out.lines.join('\n'))
  assert.ok(out.lines.includes('  NOT COPIED  Silicone Spatula: bad price, stock or picture'))
  assert.match(out.lines[2], /new: 10 /)
  // mapProduct never lets a price of 0 through, so that half of the rule is pinned on the check itself.
  const ok = { price: 100, stock: 3, images: ['https://img.example.invalid/a.jpg'], variants: [{ price: null, stock: 1 }, { price: 90, stock: 2 }] }
  assert.equal(notCopyable(ok), false)
  for (const bad of [{ price: 0 }, { price: NaN }, { price: null }, { price: '100' }, { stock: 1.5 }, { stock: '3' }, { images: [null] },
    { variants: [{ price: 0, stock: 1 }] }, { variants: [{ price: null, stock: 0.5 }] }]) {
    assert.equal(notCopyable({ ...ok, ...bad }), true, JSON.stringify(bad))
  }
})

test('a fixture run makes no network call', async () => {
  const reads = fixtureReads(fixturePath('vendor-catalog.json'))
  const before = pathReads
  const db = fakeDb([[/SELECT id FROM categories WHERE slug/, () => []]])
  await run(db, VENDOR, { fetchRaw: reads.fetchRaw })
  assert.ok(pathReads > before, 'the category names did not come from the function handed in')
  assert.equal(fetchCalls, 0)
  // The fixture's own category paths, as a Map like the one the Daraz read returns.
  const paths = await reads.fetchPaths()
  assert.ok(paths instanceof Map)
  assert.deepEqual(paths.get('991001'), ['Home & Kitchen', 'Kitchen & Dining', 'Kitchen Storage'])
  assert.equal((await reads.fetchRaw(VENDOR)).length, 12)
  // A fixture with no paths gives an empty Map: its products land in "Other".
  const bare = path.join(mkdtempSync(path.join(tmpdir(), 'catalog-fixture-')), 'bare.json')
  writeFileSync(bare, JSON.stringify({ products: vendorRaw.slice(0, 1) }))
  const none = fixtureReads(bare)
  assert.equal((await none.fetchPaths()).size, 0)
  const db2 = fakeDb([[/SELECT id FROM categories WHERE slug/, () => []]])
  await run(db2, VENDOR, { fetchRaw: none.fetchRaw, fetchPaths: none.fetchPaths })
  const created = db2.calls.find(c => /INSERT INTO categories/.test(c.sql))
  assert.deepEqual(created.params.slice(1), ['Other', 'other'])
})

const ownerOf = (sku, over = {}) => [/FROM products p\s+LEFT JOIN shops/, (sql, params) => (params[0].includes(sku) ? [{
  id: 'old-p1', sku, shop_id: 'shop-old', vendor_id: 'ven-1', shop_name: 'Old Shop', shop_status: 'ARCHIVED', connection_status: 'DISCONNECTED', seller_id: 'SELLER-1', ...over,
}] : [])]

test('a product owned by the same vendor\'s archived shop is moved, not inserted, and keeps its id', async () => {
  const moved = siteRow(1, { id: 'old-p1', sku: 'DZ-9910000001', name: 'Bamboo Cutting Board', price: 903, contentHash: 'x' })
  const db = fakeDb([
    ownerOf('DZ-9910000001'),
    [/^\s*SELECT id, sku, name, price/, (sql, params, calls) => (calls.some(c => IS.move(c.sql)) ? [moved] : [])],
  ])
  const out = await run(db, VENDOR)
  const moves = pick(db, IS.move)
  assert.equal(moves.length, 1)
  assert.deepEqual(moves[0].params, ['shop-v', 'old-p1', 'shop-old'])
  assert.match(moves[0].sql, /AND shop_id = \$3/)
  assert.equal(inserts(db).length, 11)
  assert.ok(!inserts(db).some(c => c.params[P.sku] === 'DZ-9910000001'))
  assert.ok(out.lines.includes('  MOVED  Bamboo Cutting Board: from Old Shop'), out.lines.join('\n'))
  assert.equal(out.moved, 1)
  assert.match(out.lines[1], /site: 1 active/)
  // The move is its own transaction, finished before the plan's begins.
  const order = db.calls.map(c => c.sql.trim()).filter(s => /^(BEGIN|COMMIT)$/.test(s) || IS.move(s) || IS.insertProduct(s)).map(s => (IS.move(s) ? 'MOVE' : IS.insertProduct(s) ? 'INSERT' : s))
  assert.deepEqual(order.slice(0, 5), ['BEGIN', 'MOVE', 'COMMIT', 'BEGIN', 'INSERT'])
})

test('in a dry run a product that would be moved is named and left out of the plan', async () => {
  const db = fakeDb([ownerOf('DZ-9910000001')])
  const out = await run(db, VENDOR, { dryRun: true })
  assert.deepEqual(pick(db, IS.write), [])
  assert.ok(out.lines.includes('  WOULD MOVE  Bamboo Cutting Board: from Old Shop'))
  assert.match(out.lines[2], /new: 11 /)
  assert.ok(!out.lines.some(l => /NEW {2}Bamboo Cutting Board/.test(l)))
})

test('a product owned by another vendor is neither moved nor inserted', async () => {
  const db = fakeDb([ownerOf('DZ-9910000001', { vendor_id: 'ven-2' })])
  const out = await run(db, VENDOR)
  assert.equal(pick(db, IS.move).length, 0)
  assert.equal(inserts(db).length, 11)
  assert.ok(!inserts(db).some(c => c.params[P.sku] === 'DZ-9910000001'))
  assert.ok(out.lines.includes('  NOT COPIED  Bamboo Cutting Board: already listed by another shop'))
  assert.deepEqual(out.conflicts.map(c => c.sku), ['DZ-9910000001'])
  assert.equal(out.moved, 0)
})

test('a small shop that shrank is copied and a large one is refused with the --accept-shrink hint', async () => {
  const two = async () => vendorRaw.slice(0, 2)
  const small = fakeDb(existing(Array.from({ length: 15 }, (_, i) => siteRow(i + 1))))
  const out = await run(small, VENDOR, { fetchRaw: two })
  assert.equal(small.calls.filter(c => /SET is_active = false/.test(c.sql)).length, 15)
  assert.match(out.lines[2], /hidden: 15 /)

  const large = fakeDb(existing(Array.from({ length: 30 }, (_, i) => siteRow(i + 1))))
  await assert.rejects(run(large, VENDOR, { fetchRaw: two }), err => {
    assert.equal(err.message, 'Daraz returned 2 sellable products but the site has 30; refusing to sync. If the shop really shrank, run once: node scripts/daraz/catalog-sync.mjs --shop seed-gadget-house --accept-shrink')
    return true
  })
  assert.deepEqual(pick(large, IS.write), [])

  const accepted = fakeDb(existing(Array.from({ length: 30 }, (_, i) => siteRow(i + 1))))
  const forced = await run(accepted, VENDOR, { fetchRaw: two, acceptShrink: true })
  assert.match(forced.lines[2], /hidden: 30 /)
  assert.ok(forced.lines.some(l => l.includes('--accept-shrink')), forced.lines.join('\n'))
})

test('a shop whose products are mostly in conflict is not mistaken for a shrunken catalog', async () => {
  // 30 on the site, Daraz returns 30, 28 of them held by another vendor: the guard counts what Daraz returned.
  const raw = Array.from({ length: 30 }, (_, i) => ({ ...clone(vendorRaw[0]), item_id: 9910000101 + i, skus: [{ ...vendorRaw[0].skus[0], SkuId: 9910010101 + i }] }))
  const taken = new Set(raw.slice(2).map(p => `DZ-${p.item_id}`))
  const db = fakeDb([
    [/FROM products p\s+LEFT JOIN shops/, (sql, params) => params[0].filter(s => taken.has(s)).map(sku => ({ id: `other-${sku}`, sku, shop_id: 'shop-x', vendor_id: 'ven-2', shop_name: 'X', shop_status: 'ACTIVE', connection_status: 'CONNECTED', seller_id: 'S2' }))],
    ...existing(Array.from({ length: 30 }, (_, i) => siteRow(i + 1))),
  ])
  const out = await run(db, VENDOR, { fetchRaw: async () => raw })
  assert.equal(out.conflicts.length, 28)
  assert.equal(inserts(db).length, 2)
})

test('a vendor price move of any size is applied and logged under the shop', async () => {
  const db = fakeDb(existing([siteRow(1, { sku: 'DZ-9910000001', name: 'Bamboo Cutting Board', price: 300 })]))
  const out = await run(db, VENDOR)
  const priced = db.calls.find(c => /UPDATE products SET price = \$1/.test(c.sql))
  assert.deepEqual([priced.params[0], priced.params[4]], [903, 'site-v1'])
  const logged = db.calls.filter(c => /INSERT INTO price_history/.test(c.sql))
  assert.equal(logged.length, 1)
  assert.ok(logged[0].params.includes('APPLIED') && !logged[0].params.includes('HELD'))
  assert.equal(logged[0].params.at(-1), 'shop-v')
  assert.match(out.lines[2], /price changes: 1 applied, 0 held/)
  for (const c of db.calls.filter(c => /FROM price_history/.test(c.sql))) assert.match(c.sql, /shop_id = \$/)
})

test('content is rewritten only for a product whose Daraz content changed, and its slug is never touched', async () => {
  const mapped = mapShop(vendorRaw, VENDOR, NOW)
  const same = mapped.find(m => m.sku === 'DZ-9910000001'), changed = mapped.find(m => m.sku === 'DZ-9910000003')
  const db = fakeDb(existing([
    siteRow(1, { sku: same.sku, name: same.name, price: same.price, contentHash: contentHash(same) }),
    siteRow(2, { sku: changed.sku, name: 'An older title', price: changed.price, contentHash: 'older' }),
  ]))
  const out = await run(db, VENDOR)
  const rewrites = db.calls.filter(c => /SET name = \$1, description = \$2/.test(c.sql))
  assert.equal(rewrites.length, 1)
  assert.deepEqual([rewrites[0].params[0], rewrites[0].params[4], rewrites[0].params[5]], [changed.name, contentHash(changed), 'site-v2'])
  assert.ok(!rewrites[0].sql.includes('slug'))
  assert.ok(out.lines.some(l => /content refreshed on 1 product/.test(l)), out.lines.join('\n'))
})

test('a vendor shop without an id is refused: a vendor product always has a shop', async () => {
  await assert.rejects(run(fakeDb(), { ...VENDOR, shopId: null }), /needs a shop/)
})

// ── The house shop ───────────────────────────────────────────────────────────

const HAND_MADE = [
  { id: 'hm-1', sku: 'HM-1', name: 'Hand-made one', price: 500, salePrice: null, salePriceExpiresAt: null, isActive: true, contentHash: null },
  { id: 'hm-2', sku: null, name: 'Hand-made two', price: 700, salePrice: null, salePriceExpiresAt: null, isActive: true, contentHash: null },
]
// The fake answers a statement by applying the statement's own prefix test to its rows: a statement
// that forgot the test gets every row back, hand-made ones included.
const prefixed = (sql, rows) => (sql.includes("LIKE 'DZ-%'") ? rows.filter(r => String(r.sku ?? '').startsWith('DZ-')) : rows)
function houseDb(extra = []) {
  const products = [...houseSite.map(p => ({ ...p, variants: undefined, contentHash: null })), ...HAND_MADE]
  const variants = [
    ...houseSite.flatMap(p => p.variants.map(v => ({ ...v, productId: p.id, parentSku: p.sku }))),
    { id: 'hm-v1', productId: 'hm-1', sku: 'HM-1-RED', price: null, isActive: true, parentSku: 'HM-1' },
  ]
  const flagRows = products.map((p, i) => ({
    id: p.id, sku: p.sku, categoryId: `c${i % 4}`, price: p.price, salePrice: p.salePrice, viewCount: i, stock: p.sku?.startsWith('DZ-') ? 5 : 0,
    isNew: !p.sku?.startsWith('DZ-'), isFeatured: false, createdAt: new Date(NOW.getTime() - i * 86_400_000),
  })).filter(r => products.find(p => p.id === r.id).isActive)
  return fakeDb([
    ...extra,
    [/^\s*SELECT id, sku, name, price/, sql => prefixed(sql, products)],
    [/^\s*SELECT v\.id, v\.product_id/, sql => prefixed(sql, variants.map(v => ({ ...v, sku: v.parentSku, own: v.sku }))).map(v => ({ id: v.id, productId: v.productId, sku: v.own, price: v.price, isActive: v.isActive }))],
    [/view_count AS/, sql => prefixed(sql, flagRows)],
  ])
}
const activeDz = houseSite.filter(p => p.isActive).length
const bulk = db => db.calls.filter(c => IS.onProducts(c.sql) && !IS.owners(c.sql) && !IS.byRow(c.sql) && !/^\s*INSERT/.test(c.sql))

test('every house statement that selects or updates many products carries both DZ-% and shop_id', async () => {
  const on = houseDb(), off = houseDb()
  await run(on, HOUSE)
  await run(off, HOUSE, { controls: { ...CONTROL_DEFAULTS, websiteStock: false } })
  const named = {
    'the existing products': IS.existingProducts,
    'the existing variants': IS.existingVariants,
    'the variant stock update': sql => /UPDATE product_variants v SET stock/.test(sql),
    'the product stock update': sql => /UPDATE products p SET stock/.test(sql),
    'the flags query': IS.flags,
  }
  for (const [what, is] of Object.entries(named)) assert.equal(pick(on, is).length, 1, `${what} was not run`)
  assert.equal(pick(off, sql => /SET track_inventory = false/.test(sql)).length, 1, 'the stock-off update was not run')
  assert.equal(pick(off, sql => /UPDATE products p SET stock/.test(sql)).length, 0)
  for (const db of [on, off]) {
    assert.ok(bulk(db).length >= 7)
    for (const c of bulk(db)) {
      assert.ok(c.sql.includes("LIKE 'DZ-%'") && c.sql.includes('shop_id'), `not both: ${c.sql}`)
      assert.ok(c.sql.includes('shop_id IS NULL'), `a product with no shop is the house shop's: ${c.sql}`)
      assert.ok(c.params.includes('shop-house'), c.sql)
    }
  }
})

test('a hand-made product of the house shop is not in the existing list, the flag refresh or the stock-off update', async () => {
  for (const controls of [CONTROL_DEFAULTS, { ...CONTROL_DEFAULTS, websiteStock: false }]) {
    const db = houseDb()
    const out = await run(db, HOUSE, { controls })
    assert.equal(out.lines[1], `Daraz: ${golden.mappedSkus.length} sellable products | site: ${activeDz} active`)
    assert.ok(!out.lines.some(l => l.includes('Hand-made')), out.lines.join('\n'))
    for (const c of db.calls.filter(c => /^\s*(UPDATE|DELETE)/.test(c.sql))) {
      for (const p of c.params) assert.ok(!['hm-1', 'hm-2', 'hm-v1'].includes(p), `a hand-made row is written by: ${c.sql}`)
    }
    // The flags were really refreshed, so the absence above means something.
    assert.ok(db.calls.some(c => /SET is_new = \$1, is_featured = \$2/.test(c.sql)))
  }
})

test('a house run does what the pinned plan says, with the supplier, no hash, and its result on the shop row', async () => {
  const db = houseDb()
  const out = await run(db, HOUSE)
  const plan = golden.plans.default.plan
  assert.match(db.calls[0].sql, /^UPDATE products SET shop_id = \$1 WHERE shop_id IS NULL AND sku LIKE 'DZ-%'$/)
  assert.deepEqual(db.calls[0].params, ['shop-house'])
  assert.deepEqual(inserts(db).map(c => c.params[P.sku]), plan.create.map(m => m.sku))
  for (const [i, c] of inserts(db).entries()) {
    assert.equal(c.params[P.description], plan.create[i].description, 'a house description is stored as received')
    assert.deepEqual([c.params[P.supplier], c.params[P.shop], c.params[P.hash]], ['sup-1', 'shop-house', null])
  }
  assert.deepEqual(db.calls.filter(c => /SET is_active = false, updated_at/.test(c.sql)).map(c => c.params[0]), plan.deactivate.map(d => d.id))
  assert.match(out.lines[0], /^Daraz sync \d{4}-\d\d-\d\d \d\d:\d\d UTC$/)
  assert.match(out.lines[2], new RegExp(`\\| new: ${plan.create.length} \\| hidden: ${plan.deactivate.length} \\| restored: ${plan.reactivate.length} \\|`))
  // Price history rows of the house shop carry no shop, as they always have, and held ones are read the same way.
  const logged = db.calls.filter(c => /INSERT INTO price_history/.test(c.sql))
  assert.ok(logged.length > 0)
  assert.ok(logged.every(c => c.params.at(-1) === null))
  assert.ok(logged.some(c => c.params.includes('HELD')), 'the house shop keeps its price hold')
  for (const c of db.calls.filter(c => /FROM price_history/.test(c.sql))) assert.match(c.sql, /shop_id IS NULL OR shop_id = \$/)
  assert.equal(db.calls.filter(c => /SET name = \$1, description = \$2/.test(c.sql)).length, 0, 'no content refresh for the house shop')
  const result = db.calls.find(c => /UPDATE shops SET catalog_synced_at/.test(c.sql))
  assert.deepEqual([result.params[0], result.params[1]], ['shop-house', 'OK'])
  assert.equal(out.moved, 0)
})

test('a house run with no house shop row scopes by shop_id IS NULL and inserts products with no shop', async () => {
  const db = houseDb()
  const out = await run(db, NO_HOUSE_SHOP)
  assert.equal(out.lines[1], `Daraz: ${golden.mappedSkus.length} sellable products | site: ${activeDz} active`)
  assert.ok(bulk(db).length >= 6)
  for (const c of bulk(db)) {
    assert.ok(c.sql.includes("LIKE 'DZ-%'") && c.sql.includes('shop_id IS NULL'), c.sql)
    assert.ok(!/shop_id = \$/.test(c.sql), `names a shop that does not exist: ${c.sql}`)
  }
  assert.equal(inserts(db).length, golden.plans.default.plan.create.length)
  assert.ok(inserts(db).every(c => c.params[P.shop] === null))
  assert.equal(db.calls.filter(c => /SET shop_id/.test(c.sql)).length, 0, 'nothing is claimed for a shop that does not exist')
  assert.equal(db.calls.filter(c => /UPDATE shops/.test(c.sql)).length, 0, 'there is no shop row to write')
  for (const c of db.calls.filter(c => /FROM price_history/.test(c.sql))) assert.match(c.sql, /shop_id IS NULL/)
})

test('a house run moves nothing', async () => {
  const fresh = golden.plans.default.plan.create[0]
  const db = houseDb([ownerOf(fresh.sku)])
  const out = await run(db, HOUSE)
  assert.equal(pick(db, IS.move).length, 0)
  assert.equal(out.moved, 0)
  assert.ok(out.lines.includes(`  NOT COPIED  ${fresh.name}: already listed by another shop`), out.lines.join('\n'))
  assert.ok(!inserts(db).some(c => c.params[P.sku] === fresh.sku))
  assert.equal(inserts(db).length, golden.plans.default.plan.create.length - 1)
})

// ── The margin over Daraz (house shop only) ──────────────────────────────────

const IS_FIGURES = {
  products: sql => /UPDATE products p SET daraz_price = /.test(sql),
  variants: sql => /UPDATE product_variants v SET daraz_price = /.test(sql),
  reads: sql => /price_rule|daraz_price/.test(sql) && /^\s*SELECT/.test(sql) && !/FROM shops WHERE id = \$1/.test(sql),
  // The shop's own rule, read again under the lock just before the plan.
  shopRule: sql => /^\s*SELECT price_rule AS "priceRule"[\s\S]*FROM shops WHERE id = \$1/.test(sql),
}
// A seller saved this while the run was waiting for Daraz: the shops row as it is now.
const savedRule = row => [[/FROM shops WHERE id = \$1/, () => [row]]]
const paidOf = m => (m.salePrice != null && m.salePrice < m.price ? m.salePrice : m.price)
const heldSkus = new Set([
  ...golden.plans.default.plan.priceChanges.filter(c => c.held).map(c => c.sku),
  ...golden.plans.default.plan.variantChanges.filter(vc => vc.priceUpdates.some(u => u.held)).map(vc => vc.productSku),
])

test('a house run stores Daraz\'s own prices after the plan commits, scoped like every other statement', async () => {
  for (const shop of [HOUSE, NO_HOUSE_SHOP]) {
    const db = houseDb()
    await run(db, shop)
    const [products] = pick(db, IS_FIGURES.products), [variants] = pick(db, IS_FIGURES.variants)
    assert.ok(products && variants, 'one statement per table')
    assert.equal(pick(db, IS_FIGURES.products).length + pick(db, IS_FIGURES.variants).length, 2)
    const commit = db.calls.findIndex(c => c.sql === 'COMMIT')
    assert.ok(commit >= 0 && db.calls.indexOf(products) > commit && db.calls.indexOf(variants) > commit, 'after the plan\'s transaction')
    assert.match(products.sql, /daraz_price_at = now\(\)/)
    for (const c of [products, variants]) {
      assert.ok(c.sql.includes("LIKE 'DZ-%'") && c.sql.includes('shop_id IS NULL'), c.sql)
      if (shop === HOUSE) assert.ok(c.params.includes('shop-house'))
      else assert.ok(!/shop_id = \$/.test(c.sql))
    }
    // Every mapped product, at the Daraz price (the golden mapping), and every mapped variant, except the
    // products whose move the run holds: those wait for an approval, with nothing stored.
    assert.ok(heldSkus.size > 0, 'the fixture holds a price move')
    const kept = golden.mapped.filter(m => !heldSkus.has(m.sku))
    assert.deepEqual(products.params[0], kept.map(m => m.sku))
    assert.deepEqual(products.params[1], kept.map(m => m.price))
    assert.deepEqual(products.params[2], kept.map(m => m.salePrice))
    const vs = kept.flatMap(m => m.variants.map(v => [v.sku, v.price ?? paidOf(m)]))
    assert.deepEqual(variants.params[0], vs.map(v => v[0]))
    assert.deepEqual(variants.params[1], vs.map(v => v[1]))
    // The rules and stored figures are read with the same scope.
    const reads = pick(db, IS_FIGURES.reads)
    assert.equal(reads.length, 2)
    for (const c of reads) assert.ok(c.sql.includes("LIKE 'DZ-%'") && c.sql.includes('shop_id IS NULL'), c.sql)
  }
})

test('a dry run stores no Daraz price', async () => {
  for (const [db, shop] of [[houseDb(), HOUSE], [fakeDb(), VENDOR]]) {
    await run(db, shop, { dryRun: true })
    assert.equal(pick(db, IS_FIGURES.products).length + pick(db, IS_FIGURES.variants).length, 0)
  }
})

// ── A seller shop's price rule ───────────────────────────────────────────────

const pricingRows = rows => [[/^\s*SELECT sku, price_rule/, () => rows]]
const pricingRow = (sku, over = {}) => ({
  sku, priceRule: null, priceRuleValue: null, darazPrice: null, darazSalePrice: null,
  price: 100, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null, ...over,
})
const priceOf = (db, name) => inserts(db).find(c => c.params[P.name] === name).params[P.price]

test('a vendor run stores Daraz\'s own prices, not the shop\'s, under its shop and after the plan commits', async () => {
  const db = fakeDb()
  await run(db, VENDOR)
  const [products] = pick(db, IS_FIGURES.products), [variants] = pick(db, IS_FIGURES.variants)
  assert.ok(products && variants)
  const commit = db.calls.findIndex(c => c.sql === 'COMMIT')
  assert.ok(db.calls.indexOf(products) > commit && db.calls.indexOf(variants) > commit)
  for (const c of [products, variants, ...pick(db, IS_FIGURES.reads)]) {
    assert.ok(/shop_id = \$/.test(c.sql) && c.params.includes('shop-v') && !c.sql.includes('DZ-%'), c.sql)
  }
  assert.equal(pick(db, IS_FIGURES.reads).length, 2)
  assert.equal(pick(db, IS_FIGURES.shopRule).length, 1)
  // The board is Rs 950 on Daraz and Rs 903 in this shop (5% below): 950 is what is stored.
  const at = products.params[0].indexOf('DZ-9910000001')
  assert.equal(products.params[1][at], 950)
  assert.equal(priceOf(db, 'Bamboo Cutting Board'), 903)
})

test('a rule saved after the run was handed its shop is the rule the run prices with', async () => {
  // catalog-sync.mjs reads every shop before the first run: this shop object still says 5% below.
  const db = fakeDb(savedRule({ priceRule: 'AMOUNT', pricePercent: 0, priceAmount: -50 }))
  const order = []
  const out = await run(db, VENDOR, { fetchRaw: async () => { order.push('daraz'); return vendorRaw } })
  assert.equal(priceOf(db, 'Bamboo Cutting Board'), 900, 'Rs 50 below Daraz 950, not 5% below')
  assert.ok(out.lines.includes('price rule: Rs 50 below Daraz | 0 with own rule | 0 set by the seller'))
  // Read once, by the shop's id, after Daraz answered and before anything is written.
  const [read] = pick(db, IS_FIGURES.shopRule)
  assert.equal(pick(db, IS_FIGURES.shopRule).length, 1)
  assert.deepEqual(read.params, ['shop-v'])
  assert.deepEqual(order, ['daraz'])
  const firstWrite = db.calls.findIndex(c => c.sql === 'BEGIN')
  const pricingReads = pick(db, IS_FIGURES.reads).map(c => db.calls.indexOf(c))
  assert.ok(db.calls.indexOf(read) < firstWrite && pricingReads.every(i => i > db.calls.indexOf(read) && i < firstWrite))
  // Saved back to "the old percent" (no rule row values) is read as well: nothing is remembered from the stale object.
  const back = fakeDb(savedRule({ priceRule: null, pricePercent: 0, priceAmount: null }))
  await run(back, VENDOR)
  assert.equal(priceOf(back, 'Bamboo Cutting Board'), 950)
})

test('the house run reads no shop rule: its margin is the admin\'s setting', async () => {
  const db = fakeDb()
  await run(db, HOUSE)
  assert.equal(pick(db, IS_FIGURES.shopRule).length, 0)
})

test('a price the seller typed before the run planned is never overwritten by that run', async () => {
  // The product is on the site at the typed Rs 777; the rule rows say MANUAL when the run reads them under its lock.
  const sku = `DZ-${vendorRaw[0].item_id}`
  const site = [{ id: 'site-1', sku, name: 'Typed', price: 777, salePrice: null, salePriceExpiresAt: null, isActive: true, contentHash: null }]
  const db = fakeDb([
    [/^\s*SELECT id, sku, name, price/, () => site],
    [/^\s*SELECT sku, price_rule AS "priceRule"/, () => [{ sku, priceRule: 'MANUAL', priceRuleValue: null, darazPrice: null, darazSalePrice: null, price: 777, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null }]],
  ])
  const out = await run(db, VENDOR)
  const priceWrites = db.calls.filter(c => /^\s*UPDATE products SET price = /.test(c.sql) && c.params.includes('site-1'))
  assert.deepEqual(priceWrites, [])
  assert.ok(out.lines.some(l => l.endsWith('1 set by the seller')))
})

test('each option\'s regular Daraz price is stored beside what the shopper pays for it', async () => {
  const db = fakeDb()
  await run(db, VENDOR)
  const [variants] = pick(db, IS_FIGURES.variants)
  assert.match(variants.sql, /SET daraz_price = d\.price, daraz_regular_price = d\.regular/)
  const [skus, paid, regular] = variants.params
  assert.ok(skus.length > 0 && paid.length === skus.length && regular.length === skus.length)
  const bySkuId = new Map(vendorRaw.flatMap(i => i.skus ?? []).map(s => [`DZ-${s.SkuId}`, Number(s.price)]))
  for (const [i, s] of skus.entries()) {
    assert.equal(regular[i], bySkuId.get(s), s)
    assert.ok(paid[i] <= regular[i], s)
  }
  assert.equal(variants.params[3], 'shop-v')
})

test('a shop that was never given a rule is priced as before and its run says nothing about one', async () => {
  const before = fakeDb(), after = fakeDb()
  const old = await run(before, VENDOR)
  const now = await run(after, { ...VENDOR, priceRule: null, priceAmount: null })
  assert.deepEqual(inserts(after).map(c => c.params[P.price]), inserts(before).map(c => c.params[P.price]))
  assert.deepEqual(now.lines.slice(1), old.lines.slice(1))
  assert.ok(!now.lines.some(l => l.startsWith('price rule:')))
})

test('a shop\'s rule prices its products: a percent, rupees off, or the Daraz price', async () => {
  const cases = [
    [{ priceRule: 'PERCENT', pricePercent: -8, priceAmount: null }, 874, 'price rule: 8% below Daraz | 0 with own rule | 0 set by the seller'],
    [{ priceRule: 'AMOUNT', pricePercent: 0, priceAmount: -50 }, 900, 'price rule: Rs 50 below Daraz | 0 with own rule | 0 set by the seller'],
    [{ priceRule: 'AMOUNT', pricePercent: 0, priceAmount: 25 }, 975, 'price rule: Rs 25 above Daraz | 0 with own rule | 0 set by the seller'],
    // The percent column is not read once the shop has a rupee rule or Same as Daraz.
    [{ priceRule: 'SAME', pricePercent: -5, priceAmount: null }, 950, 'price rule: Same as Daraz | 0 with own rule | 0 set by the seller'],
  ]
  for (const [rule, price, line] of cases) {
    const db = fakeDb()
    const out = await run(db, { ...VENDOR, ...rule })
    assert.equal(priceOf(db, 'Bamboo Cutting Board'), price, JSON.stringify(rule))
    assert.ok(out.lines.includes(line), out.lines.join('\n'))
    // What is stored as the Daraz price is still Daraz's own.
    const stored = pick(db, IS_FIGURES.products)[0].params
    assert.equal(stored[1][stored[0].indexOf('DZ-9910000001')], 950)
  }
})

test('a product\'s own rule replaces the shop\'s, and a price the seller set is left alone', async () => {
  const board = siteRow(1, { sku: 'DZ-9910000001', name: 'Bamboo Cutting Board', price: 903 })
  const priceWrites = db => db.calls.filter(c => /^\s*UPDATE products SET price = \$1/.test(c.sql) && c.params.includes(board.id))

  // Its own rule: Rs 100 below Daraz (950), in a shop that is 5% below.
  const own = fakeDb([...existing([board]), ...pricingRows([pricingRow(board.sku, { priceRule: 'AMOUNT', priceRuleValue: -100, price: 903 })])])
  const out = await run(own, VENDOR)
  assert.equal(priceWrites(own).length, 1)
  assert.equal(priceWrites(own)[0].params[0], 850)
  assert.ok(out.lines.includes('price rule: 5% below Daraz | 1 with own rule | 0 set by the seller'), out.lines.join('\n'))
  // The move is written to the price history under the shop.
  const history = own.calls.find(c => /INSERT INTO price_history/.test(c.sql))
  assert.equal(history.params.at(-1), 'shop-v')

  // Set by the seller: Rs 777 stays, whatever Daraz and the shop's rule say.
  const manual = fakeDb([...existing([{ ...board, price: 777 }]), ...pricingRows([pricingRow(board.sku, { priceRule: 'MANUAL', price: 777 })])])
  const kept = await run(manual, VENDOR)
  assert.equal(priceWrites(manual).length, 0)
  assert.ok(kept.lines.includes('price rule: 5% below Daraz | 0 with own rule | 1 set by the seller'), kept.lines.join('\n'))
  // Daraz's own price is stored for it all the same, so a later rule can be applied at once.
  const stored = pick(manual, IS_FIGURES.products)[0].params
  assert.equal(stored[1][stored[0].indexOf(board.sku)], 950)
})

test('with no margin the house run says nothing about one; with a default it prices new products over Daraz and says so', async () => {
  const plain = await run(houseDb(), HOUSE)
  assert.ok(!plain.lines.some(l => l.startsWith('margin:')))

  const db = houseDb()
  const out = await run(db, HOUSE, { controls: { ...CONTROL_DEFAULTS, marginMode: 'PERCENT', marginValue: 10 } })
  assert.ok(out.lines.includes('margin: default +10% | 0 with own rule | 0 manual'), out.lines.join('\n'))
  const create = golden.plans.default.plan.create
  assert.ok(create.length > 0)
  assert.deepEqual(inserts(db).map(c => c.params[P.price]), create.map(m => Math.max(1, Math.round(m.price * 1.1))))
  // What is stored as the Daraz price is still Daraz's own.
  const stored = pick(db, IS_FIGURES.products)[0].params
  const daraz = new Map(golden.mapped.map(m => [m.sku, m.price]))
  assert.ok(stored[0].length > 0)
  assert.deepEqual(stored[1], stored[0].map(sku => daraz.get(sku)))
  // And the two moves Daraz made that the run holds are still not stored.
  for (const sku of heldSkus) assert.ok(!stored[0].includes(sku), sku)
})

test('a stored MANUAL rule keeps the site price through a house run', async () => {
  const target = houseSite.find(p => p.isActive && golden.plans.default.plan.priceChanges.some(c => c.sku === p.sku && !c.held))
  assert.ok(target, 'the fixture has an applied price change')
  const rules = [[/^\s*SELECT sku, price_rule/, () => [{
    sku: target.sku, priceRule: 'MANUAL', priceRuleValue: null, darazPrice: null, darazSalePrice: null,
    price: target.price, salePrice: target.salePrice, salePriceStartsAt: null, salePriceExpiresAt: target.salePriceExpiresAt,
  }]]]
  const db = houseDb(rules)
  await run(db, HOUSE)
  const writes = db.calls.filter(c => /^\s*UPDATE products SET price = \$1/.test(c.sql))
  assert.ok(writes.length > 0)
  assert.ok(!writes.some(c => c.params.includes(target.id)), 'the manual product is not repriced')
})

test('claimUnowned takes only DZ- products that have no shop', async () => {
  const db = fakeDb()
  await claimUnowned(db, 'shop-house')
  assert.deepEqual(db.calls, [{ sql: `UPDATE products SET shop_id = $1 WHERE shop_id IS NULL AND sku LIKE 'DZ-%'`, params: ['shop-house'] }])
})

// ── Both ─────────────────────────────────────────────────────────────────────

test('the ids are filled only where they are empty', async () => {
  for (const [shop, db] of [[VENDOR, fakeDb()], [HOUSE, houseDb()], [NO_HOUSE_SHOP, houseDb()]]) {
    await run(db, shop)
    const fills = db.calls.filter(c => /SET daraz_(item|sku)_id = /.test(c.sql))
    assert.equal(fills.length, 2, 'one statement for products, one for variants')
    for (const c of fills) {
      assert.ok(c.sql.includes('COALESCE') && c.sql.includes('IS NULL'), c.sql)
      assert.ok(c.sql.includes('shop_id'), c.sql)
    }
    assert.match(fills[0].sql, /daraz_category_id = COALESCE\(p\.daraz_category_id/)
  }
  // A merged family's variants carry the item each came from (house fixture: three items, one product).
  const db = houseDb()
  await run(db, HOUSE)
  const variantFill = db.calls.find(c => /SET daraz_sku_id = /.test(c.sql))
  const [skus, items] = variantFill.params
  const family = ['DZ-9900010015', 'DZ-9900010016', 'DZ-9900010017'].map(s => items[skus.indexOf(s)])
  assert.deepEqual(family, ['9900000009', '9900000010', '9900000011'])
})

test('when the lock is not obtained nothing else is asked of the database', async () => {
  let ran = false
  const busy = fakeDb([[/pg_try_advisory_lock/, () => [{ locked: false }]]])
  const out = await withShopLock(busy, 'shop-v', async () => { ran = true })
  assert.deepEqual(out, { locked: false })
  assert.equal(ran, false)
  assert.equal(busy.calls.length, 1)
  assert.match(busy.calls[0].sql, /pg_try_advisory_lock\(hashtext\('daraz-catalog:' \|\| \$1\)\)/)
  assert.deepEqual(busy.calls[0].params, ['shop-v'])

  // Obtained: the work runs, its result comes back, and the lock is given up even when the work throws.
  const free = fakeDb([[/pg_try_advisory_lock/, () => [{ locked: true }]]])
  assert.deepEqual(await withShopLock(free, 'house', async () => 7), { locked: true, result: 7 })
  assert.match(free.calls.at(-1).sql, /pg_advisory_unlock/)
  const failing = fakeDb([[/pg_try_advisory_lock/, () => [{ locked: true }]]])
  await assert.rejects(withShopLock(failing, 'house', async () => { throw new Error('boom') }), /boom/)
  assert.match(failing.calls.at(-1).sql, /pg_advisory_unlock/)
})

test('no catalog test reached the network', () => {
  assert.equal(fetchCalls, 0)
})

test('a run that finds a price save holding the lock asks again, a wait apart, and then gives up', async () => {
  const waits = []
  const sleep = async ms => { waits.push(ms) }
  let asked = 0
  const freed = fakeDb([[/pg_try_advisory_lock/, () => [{ locked: ++asked === 3 }]]])
  assert.deepEqual(await withShopLock(freed, 'shop-v', async () => 'ran', { tries: 5, waitMs: 10_000, sleep }), { locked: true, result: 'ran' })
  assert.deepEqual([asked, waits], [3, [10_000, 10_000]])
  assert.match(freed.calls.at(-1).sql, /pg_advisory_unlock/)

  let ran = false
  waits.length = 0
  const held = fakeDb([[/pg_try_advisory_lock/, () => [{ locked: false }]]])
  assert.deepEqual(await withShopLock(held, 'shop-v', async () => { ran = true }, { tries: 4, waitMs: 10_000, sleep }), { locked: false })
  assert.deepEqual([ran, held.calls.length, waits.length], [false, 4, 3])
})

// ── Store offers (a platform shop that is not the house shop) ────────────────

const BALAPASA = { shopId: 'shop-bp', vendorId: 'ven-p', sellerId: 'SELLER-BP', slug: 'balapasa', name: 'Bala Pasa', isPlatform: true, isHouse: false, pricePercent: 0, priceRule: null, catalogSync: true, houseShopId: 'shop-house' }
// Three of the vendor fixture's items made copies of house listings: one of a one-SKU house product, one of a house
// product's two variants, and one whose house SKU is not on the site.
const copiedRaw = () => {
  const raw = clone(vendorRaw)
  raw[0].skus[0].SellerSku = 'TW-9900010009' // Bamboo Cutting Board
  raw[5].skus[0].SellerSku = 'TW-9900010001' // Cotton Apron, two SKUs
  raw[5].skus[1].SellerSku = 'TW-9900010002'
  raw[7].skus[0].SellerSku = 'TW-9900099999' // Phone Stand: no house row
  return raw
}
const COPIES = ['DZ-9910000001', 'DZ-9910000006', 'DZ-9910000008', 'DZ-9910010001', 'DZ-9910010006', 'DZ-9910010007', 'DZ-9910010009']
const offerTable = [/to_regclass\('public\.product_offers'\)/, () => [{ ok: true }]]
const houseRows = [
  [/FROM product_variants v JOIN products p[\s\S]*v\.daraz_sku_id = ANY/, () => [
    { id: 'v-red', productId: 'p-mug', sku: 'DZ-9900010001', darazSkuId: '9900010001' },
    { id: 'v-blue', productId: 'p-mug', sku: 'DZ-9900010002', darazSkuId: null },
  ]],
  [/SELECT p\.id, p\.daraz_sku_id/, () => [{ id: 'p-board', darazSkuId: '9900010009' }]],
]
const offerInsert = db => db.calls.find(c => /INSERT INTO product_offers/.test(c.sql))

test('a platform shop\'s copies of house listings become offers on the house products, never products', async () => {
  const db = fakeDb([offerTable, ...houseRows])
  const out = await run(db, BALAPASA, { fetchRaw: async () => copiedRaw() })
  const made = inserts(db).map(c => c.params[P.sku])
  assert.equal(made.length, 9)
  for (const sku of COPIES) assert.ok(!made.includes(sku), `${sku} was inserted as a product`)

  const ins = offerInsert(db)
  assert.ok(ins, 'no offer was written')
  const [, products, variants, sellerSkus, items, skuIds, darazPrices, darazSales, prices, sales, stock, shop] = ins.params
  assert.deepEqual(products, ['p-board', 'p-mug', 'p-mug'])
  assert.deepEqual(variants, [null, 'v-red', 'v-blue'])
  assert.deepEqual(sellerSkus, ['TW-9900010009', 'TW-9900010001', 'TW-9900010002'])
  assert.deepEqual(items, ['9910000001', '9910000006', '9910000006'])
  assert.deepEqual(skuIds, ['9910010001', '9910010006', '9910010007'])
  assert.deepEqual([darazPrices, darazSales, prices, sales, stock], [[950, 600, 450], [null, null, null], [950, 600, 450], [null, null, null], [12, 5, 7]])
  assert.equal(shop, 'shop-bp')
  // It comes after the plan's COMMIT, and the offers Daraz no longer lists drop to stock 0.
  assert.ok(db.calls.indexOf(ins) > db.calls.findIndex(c => c.sql.trim() === 'COMMIT'))
  const gone = db.calls.find(c => /UPDATE product_offers SET stock = 0/.test(c.sql))
  assert.deepEqual(gone.params, ['shop-bp', skuIds])
  assert.ok(!/is_active = /.test(ins.sql.split('ON CONFLICT')[1]), 'an upsert never switches an offer back on')

  // No writer of products or variants (stock, Daraz figures, ids, videos, flags) is handed a copy.
  for (const c of db.calls.filter(c => /^\s*UPDATE/.test(c.sql) && IS.onProducts(c.sql))) {
    const params = JSON.stringify(c.params)
    for (const sku of COPIES) assert.ok(!params.includes(sku), `${sku} reached: ${c.sql}`)
  }
  // The house rows are looked up as the house run scopes its own.
  const lookups = db.calls.filter(c => /^\s*SELECT[\s\S]*daraz_sku_id = ANY/.test(c.sql))
  assert.equal(lookups.length, 2)
  for (const c of lookups) assert.ok(c.sql.includes("LIKE 'DZ-%'") && c.sql.includes('shop_id IS NULL') && c.params.includes('shop-house'), c.sql)

  assert.ok(out.lines.includes('store offers: 3 SKUs of 2 copies of house listings | not copied: 1'), out.lines.join('\n'))
  assert.ok(out.lines.includes('  NOT COPIED  Phone Stand: no house product for TW-9900099999'))
  assert.match(out.lines[2], /new: 9 /)
})

test('an offer is priced by the shop\'s rule, and Daraz\'s own figures are kept beside it', async () => {
  for (const [rule, prices] of [[{ priceRule: 'PERCENT', pricePercent: 10 }, [1045, 660, 495]], [{ priceRule: 'AMOUNT', priceAmount: -50 }, [900, 550, 400]], [{ priceRule: null, pricePercent: 10 }, [1045, 660, 495]]]) {
    const db = fakeDb([offerTable, ...houseRows])
    await run(db, { ...BALAPASA, ...rule }, { fetchRaw: async () => copiedRaw() })
    const p = offerInsert(db).params
    assert.deepEqual([p[6], p[8]], [[950, 600, 450], prices], JSON.stringify(rule))
  }
})

test('an outside seller\'s TW- SKUs are its own products: its run looks for no offers', async () => {
  const db = fakeDb([offerTable, ...houseRows])
  await run(db, VENDOR, { fetchRaw: async () => copiedRaw() })
  assert.equal(inserts(db).length, 12)
  assert.equal(db.calls.filter(c => /product_offers|daraz_sku_id = ANY/.test(c.sql)).length, 0)
})

test('before the offers table is pushed a platform run writes no offer and still copies no copy as a product', async () => {
  const db = fakeDb(houseRows)
  const out = await run(db, BALAPASA, { fetchRaw: async () => copiedRaw() })
  assert.equal(inserts(db).length, 9)
  assert.equal(db.calls.filter(c => /INSERT INTO product_offers|UPDATE product_offers|daraz_sku_id = ANY/.test(c.sql)).length, 0)
  assert.ok(out.lines.includes('store offers: the product_offers table is not there yet, so 3 copies of house listings were not copied'), out.lines.join('\n'))
})

test('a platform dry run names the offers and writes nothing', async () => {
  const db = fakeDb([offerTable, ...houseRows])
  const out = await run(db, BALAPASA, { dryRun: true, fetchRaw: async () => copiedRaw() })
  assert.deepEqual(pick(db, IS.write).map(c => c.sql), [])
  assert.ok(out.lines.includes('store offers: 3 SKUs of 2 copies of house listings | not copied: 1'))
})

test('a platform shop\'s stock-only run keeps its offers\' stock in step', async () => {
  const db = fakeDb([offerTable])
  await syncShopStock(db, BALAPASA, { controls: CONTROL_DEFAULTS, fetchRaw: async () => copiedRaw(), now: NOW })
  const c = db.calls.find(c => /UPDATE product_offers o SET stock/.test(c.sql))
  assert.ok(c)
  assert.equal(c.params[2], 'shop-bp')
  assert.equal(c.params[1][c.params[0].indexOf('9910010006')], 5)
  // A seller's stock-only run asks nothing about offers.
  const other = fakeDb([offerTable])
  await syncShopStock(other, VENDOR, { controls: CONTROL_DEFAULTS, fetchRaw: async () => copiedRaw(), now: NOW })
  assert.equal(other.calls.filter(c => /product_offers/.test(c.sql)).length, 0)
})
