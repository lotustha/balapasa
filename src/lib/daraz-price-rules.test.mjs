import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildState, planReprice, readListing, fetchItems, itemIdsOf, previewDefault, ruleState, approveHeldWrite, HELD_MANUAL,
} from './daraz-price-rules.mjs'
import { mapProduct } from '../../scripts/daraz/map.mjs'

const now = new Date('2026-12-08T06:00:00Z')

const product = (over = {}) => ({
  price: 1100, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null,
  darazPrice: 1000, darazSalePrice: null, darazPriceAt: new Date('2026-12-07T00:30:00Z'),
  priceRule: null, priceRuleValue: null, sku: 'DZ-111', name: 'Lamp',
  ...over,
})
// A variant's regular Daraz price is its Daraz price unless a test says a sale separates them.
const variant = (over = {}) => {
  const v = { id: 'v1', title: 'Black', sku: 'DZ-9001', isActive: true, darazPrice: null, price: null, ...over }
  return 'darazRegularPrice' in over ? v : { ...v, darazRegularPrice: v.darazPrice }
}

// ── state ────────────────────────────────────────────────────────────────────

test('ruleState: no rule or a bad one is DEFAULT, a stored rule is read back', () => {
  assert.deepEqual(ruleState(null, null), { mode: 'DEFAULT', value: 0 })
  assert.deepEqual(ruleState('NONSENSE', 3), { mode: 'DEFAULT', value: 0 })
  assert.deepEqual(ruleState('PERCENT', 10), { mode: 'PERCENT', value: 10 })
  assert.deepEqual(ruleState('MANUAL', null), { mode: 'MANUAL', value: 0 })
})

test('buildState: comparison of site against Daraz, rule over the shop default', () => {
  const s = buildState({ product: product(), variants: [], shopDefault: { mode: 'PERCENT', value: 10 }, saleLive: false })
  assert.equal(s.eligible, true)
  assert.deepEqual(s.daraz, { price: 1000, salePrice: null, visible: 1000, checkedAt: '2026-12-07T00:30:00.000Z' })
  assert.deepEqual(s.site, { price: 1100, salePrice: null, visible: 1100 })
  assert.deepEqual(s.rule, { mode: 'DEFAULT', value: 0 })
  assert.deepEqual(s.shopDefault, { mode: 'PERCENT', value: 10 })
  assert.deepEqual(s.effective, { mode: 'PERCENT', value: 10, own: false })
  assert.deepEqual(s.comparison, { diff: 100, percent: 10, status: 'higher' })
  assert.equal(s.listed, null)
})

test('buildState: site visible follows the live sale only', () => {
  const p = product({ price: 1200, salePrice: 900 })
  assert.equal(buildState({ product: p, variants: [], shopDefault: { mode: 'NONE', value: 0 }, saleLive: true }).site.visible, 900)
  assert.equal(buildState({ product: p, variants: [], shopDefault: { mode: 'NONE', value: 0 }, saleLive: false }).site.visible, 1200)
})

test('buildState: no stored Daraz price gives no comparison and no check time', () => {
  const s = buildState({ product: product({ darazPrice: null, darazPriceAt: null }), variants: [], shopDefault: { mode: 'NONE', value: 0 }, saleLive: false })
  assert.equal(s.comparison, null)
  assert.equal(s.daraz.visible, null)
  assert.equal(s.daraz.checkedAt, null)
})

test('buildState: a variant with no own price shows the site visible price', () => {
  const s = buildState({
    product: product({ price: 1200, salePrice: 1000 }),
    variants: [variant(), variant({ id: 'v2', title: 'Green', sku: 'DZ-9002', price: 1300, darazPrice: 1200, isActive: false })],
    shopDefault: { mode: 'NONE', value: 0 }, saleLive: true, listed: true,
  })
  assert.deepEqual(s.variants, [
    { id: 'v1', title: 'Black', sku: 'DZ-9001', isActive: true, darazPrice: null, sitePrice: 1000 },
    { id: 'v2', title: 'Green', sku: 'DZ-9002', isActive: false, darazPrice: 1200, sitePrice: 1300 },
  ])
  assert.equal(s.listed, true)
  assert.deepEqual(s.effective, { mode: 'SAME', value: 0, own: false })
})

test('buildState: form carries the stored price fields as they are, for the edit form to take over', () => {
  const s = buildState({
    product: product({ price: 1200, salePrice: 1000, salePriceStartsAt: new Date('2026-12-01T00:00:00Z'), salePriceExpiresAt: null }),
    variants: [variant(), variant({ id: 'v2', price: 1300 })],
    shopDefault: { mode: 'NONE', value: 0 }, saleLive: true,
  })
  assert.deepEqual(s.form, {
    price: 1200, salePrice: 1000, salePriceStartsAt: '2026-12-01T00:00:00.000Z', salePriceExpiresAt: null,
    // A variant with no own price stays null (the editor shows it blank), unlike sitePrice.
    variants: [{ id: 'v1', price: null }, { id: 'v2', price: 1300 }],
  })
})

// ── the write plan ──────────────────────────────────────────────────────────

const PLUS10 = { mode: 'PERCENT', value: 10, own: true }

test('planReprice: nothing for MANUAL or before a Daraz price is stored', () => {
  assert.equal(planReprice(product(), [], { mode: 'MANUAL', value: 0, own: true }, now), null)
  assert.equal(planReprice(product({ darazPrice: null }), [], PLUS10, now), null)
})

test('planReprice: a kept sale keeps its dates', () => {
  const ends = new Date('2026-12-20T00:00:00Z')
  const p = product({ price: 1000, salePrice: 800, salePriceExpiresAt: ends, darazPrice: 1000, darazSalePrice: 800 })
  const plan = planReprice(p, [], PLUS10, now)
  assert.deepEqual(plan.product, { price: 1100, salePrice: 880, salePriceStartsAt: null, salePriceExpiresAt: ends })
  assert.equal(plan.changed, true)
  assert.deepEqual(plan.history, { oldPrice: 1000, newPrice: 1100, oldSalePrice: 800, newSalePrice: 880, changePercent: 10 })
})

test('planReprice: a sale that is no longer below the price is dropped with its dates', () => {
  const p = product({
    price: 100, salePrice: 99, salePriceStartsAt: new Date('2026-12-01T00:00:00Z'), salePriceExpiresAt: new Date('2026-12-20T00:00:00Z'),
    darazPrice: 100, darazSalePrice: 99,
  })
  const plan = planReprice(p, [], { mode: 'AMOUNT', value: -100000, own: true }, now)
  assert.deepEqual(plan.product, { price: 1, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null })
})

test('planReprice: a sale that ended on the website is dropped, never brought back from the stored figures', () => {
  // The sync holds the removal of a deep sale and keeps the old stored figures, so they still carry it.
  const ended = { price: 1000, salePrice: 600, salePriceStartsAt: new Date('2026-11-20T00:00:00Z'), salePriceExpiresAt: new Date('2026-12-07T06:00:00Z'), darazPrice: 1000, darazSalePrice: 600 }
  const same = planReprice(product(ended), [], { mode: 'SAME', value: 0, own: false }, now)
  assert.deepEqual(same.product, { price: 1000, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null })
  // The customer paid 1000 before and pays 1000 after: recorded, as no move.
  assert.deepEqual(same.history, { oldPrice: 1000, newPrice: 1000, oldSalePrice: 600, newSalePrice: null, changePercent: 0 })
  const plus = planReprice(product(ended), [], PLUS10, now)
  assert.deepEqual(plus.product, { price: 1100, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null })
  assert.equal(plus.history.changePercent, 10)
  // A variant is priced against the regular price, not the ended sale.
  const withVariant = planReprice(product(ended), [variant({ darazPrice: 1000, price: null })], PLUS10, now)
  assert.deepEqual(withVariant.variants, [])
  // An end exactly now has passed.
  assert.equal(planReprice(product({ ...ended, salePriceExpiresAt: now }), [], PLUS10, now).product.salePrice, null)
})

test('planReprice: a sale that has not started keeps its dates and stays scheduled', () => {
  const starts = new Date('2026-12-10T00:00:00Z'), ends = new Date('2026-12-20T00:00:00Z')
  const p = product({ price: 1000, salePrice: 800, salePriceStartsAt: starts, salePriceExpiresAt: ends, darazPrice: 1000, darazSalePrice: 800 })
  assert.deepEqual(planReprice(p, [], PLUS10, now).product, { price: 1100, salePrice: 880, salePriceStartsAt: starts, salePriceExpiresAt: ends })
})

test('planReprice: figures just read from Daraz (Check now) put a live sale back after an ended one, without dates', () => {
  const p = product({ price: 1000, salePrice: 800, salePriceExpiresAt: new Date('2026-12-01T00:00:00Z'), darazPrice: 1000, darazSalePrice: 800 })
  const plan = planReprice(p, [], PLUS10, now, { fresh: true })
  assert.deepEqual(plan.product, { price: 1100, salePrice: 880, salePriceStartsAt: null, salePriceExpiresAt: null })
})

test('previewDefault: an ended sale is not revived by a default, and the example shows the regular price', () => {
  const ended = product({ price: 1000, salePrice: 600, salePriceExpiresAt: new Date('2026-12-07T00:00:00Z'), darazPrice: 1000, darazSalePrice: 600, variants: [] })
  const r = previewDefault([ended], { mode: 'NONE', value: 0 }, { now, isLive: () => false })
  assert.equal(r.changes, 1)
  assert.deepEqual(r.examples, [{ name: 'Lamp', old: 1000, new: 1000 }])
  assert.equal(r.planned[0].plan.product.salePrice, null)
})

test('planReprice: variant prices equal to the product visible collapse to null; others follow', () => {
  const flat = planReprice(product({ price: 1000 }), [variant({ darazPrice: 1000, price: 1000 }), variant({ id: 'v2', darazPrice: 1000, price: null })], PLUS10, now)
  assert.deepEqual(flat.variants, [{ id: 'v1', price: null }])
  const differ = planReprice(product({ price: 1000 }), [variant({ darazPrice: 1000, price: null }), variant({ id: 'v2', darazPrice: 1500, price: 1500 })], PLUS10, now)
  assert.deepEqual(differ.variants, [{ id: 'v1', price: 1100 }, { id: 'v2', price: 1650 }])
})

test('planReprice: inactive variants and variants with no Daraz price are left alone', () => {
  const plan = planReprice(product({ price: 1000 }), [
    variant({ darazPrice: 1000, price: 1000 }),
    variant({ id: 'v2', darazPrice: 1500, price: 1500, isActive: false }),
    variant({ id: 'v3', darazPrice: null, price: 700 }),
  ], PLUS10, now)
  assert.deepEqual(plan.variants.map(v => v.id), ['v1'])
})

test('planReprice: prices already right change nothing and write no history', () => {
  const plan = planReprice(product({ price: 1100 }), [], PLUS10, now)
  assert.equal(plan.changed, false)
  assert.equal(plan.history, null)
  assert.deepEqual(plan.variants, [])
})

test('planReprice: SAME sets the Daraz price', () => {
  const plan = planReprice(product({ price: 1100 }), [], { mode: 'SAME', value: 0, own: true }, now)
  assert.equal(plan.product.price, 1000)
  assert.equal(plan.history.changePercent, -9.1)
})

// ── Approving a held price ──────────────────────────────────────────────────

test('approveHeldWrite: the held price is written and the stale stored Daraz figures are cleared', () => {
  const row = { newPrice: 1500, newSalePrice: null }
  const out = approveHeldWrite({ sku: 'DZ-111' }, row, PLUS10)
  assert.deepEqual(out, { data: { price: 1500, salePrice: null, darazPrice: null, darazSalePrice: null, darazPriceAt: null } })
  // With nothing stored, a rule save or a default applied before the next sync waits instead of undoing it.
  assert.equal(planReprice(product({ ...out.data }), [], PLUS10, now), null)
  assert.deepEqual(approveHeldWrite({ sku: 'DZ-111' }, { newPrice: 1500, newSalePrice: 1200 }, { mode: 'SAME', value: 0, own: false }).data.salePrice, 1200)
})

test('approveHeldWrite: a Manual product is refused; a product that is not from Daraz keeps the old write', () => {
  const manual = approveHeldWrite({ sku: 'DZ-111' }, { newPrice: 1500, newSalePrice: null }, { mode: 'MANUAL', value: 0, own: true })
  assert.equal(manual.status, 409)
  assert.equal(manual.error, HELD_MANUAL)
  assert.deepEqual(approveHeldWrite({ sku: 'HAND-1' }, { newPrice: 1500, newSalePrice: null }, PLUS10), { data: { price: 1500, salePrice: null } })
})

// ── Check now ───────────────────────────────────────────────────────────────

const fixture = JSON.parse(readFileSync(new URL('../../scripts/daraz/fixtures/catalog-raw.json', import.meta.url), 'utf8'))
const rawItems = Array.isArray(fixture) ? fixture : fixture.products
const sku = (SkuId, price, special = 0, over = {}) => ({ SkuId, Status: 'active', price, special_price: special, special_from_time: null, special_to_time: null, quantity: 5, ...over })

test('readListing: every recorded item reads as map.mjs prices it', () => {
  let seen = 0
  for (const item of rawItems) {
    const m = mapProduct(item, now)
    const variants = (m?.variants ?? []).map((v, i) => variant({ id: `v${i}`, sku: v.sku }))
    const r = readListing([item], variants, now)
    if (!m) { assert.deepEqual(r, { listed: false }); continue }
    seen++
    assert.equal(r.price, m.price)
    assert.equal(r.salePrice, m.salePrice)
    // What the sync stores for a variant: its own price, or the product's visible price.
    for (const [i, v] of m.variants.entries()) assert.equal(r.variants[i].darazPrice, v.price ?? (m.salePrice ?? m.price))
  }
  assert.ok(seen > 0)
})

test('readListing: cheapest active SKU is the product, sale by special price, variants matched by SkuId', () => {
  const item = { item_id: 111, status: 'Active', skus: [sku(9001, 1500, 1200), sku(9002, 1000), sku(9003, 500, 0, { Status: 'inactive' })] }
  const r = readListing([item], [variant(), variant({ id: 'v2', sku: 'DZ-9002' }), variant({ id: 'v3', sku: 'DZ-9003' })], now)
  assert.deepEqual(r, { listed: true, price: 1000, salePrice: null, variants: [{ id: 'v1', darazPrice: 1200, darazRegularPrice: 1500 }, { id: 'v2', darazPrice: 1000, darazRegularPrice: 1000 }] })
})

test('readListing: a live sale on the cheapest SKU is the sale price; a future one is not', () => {
  const live = readListing([{ status: 'Active', skus: [sku(1, 1000, 800, { special_to_time: '2099-12-31 00:00:00' })] }], [], now)
  assert.equal(live.price, 1000); assert.equal(live.salePrice, 800)
  const later = readListing([{ status: 'Active', skus: [sku(1, 1000, 800, { special_from_time: '2027-01-01 00:00:00' })] }], [], now)
  assert.equal(later.salePrice, null)
})

test('readListing: a merged family reads every item; a variant matches by its darazSkuId too', () => {
  const r = readListing(
    [{ item_id: 1, status: 'Active', skus: [sku(11, 900)] }, { item_id: 2, status: 'Active', skus: [sku(22, 700)] }],
    [variant({ id: 'a', sku: 'X', darazSkuId: '11' }), variant({ id: 'b', sku: 'DZ-22' })], now)
  assert.equal(r.price, 700)
  assert.deepEqual(r.variants, [{ id: 'a', darazPrice: 900, darazRegularPrice: 900 }, { id: 'b', darazPrice: 700, darazRegularPrice: 700 }])
})

test('readListing: not listed when no item is active or no SKU is active', () => {
  assert.deepEqual(readListing([null], [], now), { listed: false })
  assert.deepEqual(readListing([{ status: 'InActive', skus: [sku(1, 1000)] }], [], now), { listed: false })
  assert.deepEqual(readListing([{ status: 'Active', skus: [sku(1, 1000, 0, { Status: 'inactive' }), sku(2, 0)] }], [], now), { listed: false })
  // /product/item/get may leave status out: then the SKUs decide.
  assert.equal(readListing([{ skus: [sku(1, 1000)] }], [], now).listed, true)
})

test('itemIdsOf: the product item and each distinct variant item', () => {
  assert.deepEqual(itemIdsOf({ sku: 'DZ-111' }, [{ darazItemId: '111' }, { darazItemId: '222' }, { darazItemId: null }, { darazItemId: '222' }]), ['111', '222'])
  assert.deepEqual(itemIdsOf({ sku: 'LOCAL-1' }, []), [])
})

test('fetchItems: one /product/item/get per item with the token; an error is thrown', async () => {
  const calls = []
  const get = async (path, params, opts) => { calls.push([path, params, opts]); return { data: { item_id: Number(params.item_id) } } }
  const items = await fetchItems(get, ['1', '2'], 'tok')
  assert.deepEqual(items, [{ item_id: 1 }, { item_id: 2 }])
  assert.deepEqual(calls[0], ['/product/item/get', { item_id: '1' }, { accessToken: 'tok' }])
  await assert.rejects(fetchItems(async () => { throw new Error('E0001') }, ['1'], 'tok'), /E0001/)
})

// ── default margin ──────────────────────────────────────────────────────────

test('previewDefault: products with no own rule and a stored Daraz price; examples capped at 10', () => {
  const rows = [
    product({ id: 'a', name: 'A', price: 1000 }),
    product({ id: 'b', name: 'B', price: 1100 }),
    product({ id: 'c', name: 'C', priceRule: 'MANUAL' }),
    product({ id: 'd', name: 'D', darazPrice: null }),
    product({ id: 'e', name: 'E', priceRule: 'GARBAGE', price: 500 }),
    ...Array.from({ length: 12 }, (_, i) => product({ id: `x${i}`, name: `X${i}`, price: 900 })),
  ].map(p => ({ ...p, variants: [] }))
  const r = previewDefault(rows, { mode: 'PERCENT', value: 10 }, { now, isLive: () => false })
  assert.equal(r.total, 15)
  assert.equal(r.changes, 14)
  assert.equal(r.examples.length, 10)
  assert.deepEqual(r.examples[0], { name: 'A', old: 1000, new: 1100 })
  assert.equal(r.planned.length, 14)
  assert.ok(r.planned.every(x => x.plan.changed))
})

test('previewDefault: NONE puts every follower back on the Daraz price', () => {
  const r = previewDefault([{ ...product({ price: 1100 }), variants: [] }], { mode: 'NONE', value: 0 }, { now, isLive: () => false })
  assert.equal(r.changes, 1)
  assert.equal(r.planned[0].plan.product.price, 1000)
})

test('planReprice: a second apply after an ended sale was dropped does not bring the sale back', () => {
  const plus = value => ({ mode: 'PERCENT', value, own: false })
  const ended = product({ price: 1000, salePrice: 600, salePriceStartsAt: null, salePriceExpiresAt: new Date('2026-12-07T06:00:00Z'), darazPrice: 1000, darazSalePrice: 600 })
  const first = planReprice(ended, [], plus(10), now)
  assert.deepEqual(first.product, { price: 1100, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null })
  // The row as the first apply left it: the stored Daraz sale is still there, the website has none.
  const second = planReprice({ ...ended, ...first.product }, [], plus(12), now)
  assert.deepEqual(second.product, { price: 1120, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null })
})

test('planReprice: stored figures never start a sale the website is not running; Check now does', () => {
  const noSale = product({ price: 1000, salePrice: null, darazPrice: 1000, darazSalePrice: 600 })
  const SAME = { mode: 'SAME', value: 0, own: false }
  const stored = planReprice(noSale, [], SAME, now)
  assert.equal(stored.product.salePrice, null)
  assert.equal(stored.changed, false)
  assert.equal(planReprice(noSale, [], SAME, now, { fresh: true }).product.salePrice, 600)
})

// ── Options after a Daraz sale has ended ─────────────────────────────────────

const MINUS10 = { mode: 'PERCENT', value: -10, own: false }
// Daraz 1000 with a sale at 800 that has ended on the website; the stored option figures still carry the sale.
const endedSale = (over = {}) => product({
  price: 1000, salePrice: 800, salePriceStartsAt: new Date('2026-11-20T00:00:00Z'), salePriceExpiresAt: new Date('2026-12-07T06:00:00Z'),
  darazPrice: 1000, darazSalePrice: 800, ...over,
})

test('planReprice: after a sale has ended the options are priced from their regular Daraz price, never the sale', () => {
  const options = [
    variant({ id: 'v1', darazPrice: 800, darazRegularPrice: 1000, price: 800 }),
    variant({ id: 'v2', darazPrice: 960, darazRegularPrice: 1200, price: 960 }),
  ]
  const plan = planReprice(endedSale(), options, MINUS10, now)
  assert.deepEqual(plan.product, { price: 900, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null })
  // 10% below 1000 and 1200. The sale-inclusive figures would have given 720 and 864, under a product at 900.
  assert.deepEqual(plan.variants, [{ id: 'v1', price: 900 }, { id: 'v2', price: 1080 }])
  // Options that all cost what the product costs carry no price of their own.
  const flat = planReprice(endedSale(), [variant({ darazPrice: 800, darazRegularPrice: 1000, price: 800 })], MINUS10, now)
  assert.deepEqual(flat.variants, [{ id: 'v1', price: null }])
  // The same with no sale on the website at all: a sale is never started from the stored figures.
  const none = planReprice(endedSale({ salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null }), options, MINUS10, now)
  assert.deepEqual(none.variants, [{ id: 'v1', price: 900 }, { id: 'v2', price: 1080 }])
})

test('planReprice: an option whose regular Daraz price is not stored yet is left as it is when the sale is not kept', () => {
  const old = [
    variant({ id: 'v1', darazPrice: 800, darazRegularPrice: null, price: 800 }),
    variant({ id: 'v2', darazPrice: 960, darazRegularPrice: undefined, price: 960 }),
  ]
  const plan = planReprice(endedSale(), old, MINUS10, now)
  assert.equal(plan.product.price, 900)
  assert.deepEqual(plan.variants, [], 'no sale-based price is written')
  // One option stored since, one not: only the stored one moves.
  const mixed = planReprice(endedSale(), [old[0], variant({ id: 'v2', darazPrice: 960, darazRegularPrice: 1200, price: 960 })], MINUS10, now)
  assert.deepEqual(mixed.variants, [{ id: 'v2', price: 1080 }])
})

test('planReprice: while the sale runs the options follow what the shopper pays on Daraz, regular price stored or not', () => {
  const live = endedSale({ salePriceExpiresAt: new Date('2026-12-20T00:00:00Z') })
  for (const darazRegularPrice of [1000, null]) {
    const plan = planReprice(live, [variant({ id: 'v1', darazPrice: 800, darazRegularPrice, price: 800 }), variant({ id: 'v2', darazPrice: 960, darazRegularPrice: 1200, price: 960 })], MINUS10, now)
    assert.deepEqual([plan.product.price, plan.product.salePrice], [900, 720])
    assert.deepEqual(plan.variants, [{ id: 'v1', price: 720 }, { id: 'v2', price: 864 }])
  }
})

test('previewDefault (the house default margin): an ended sale prices the options from their regular price', () => {
  const p = endedSale({ variants: [variant({ id: 'v1', darazPrice: 800, darazRegularPrice: 1000, price: 800 }), variant({ id: 'v2', darazPrice: 960, darazRegularPrice: 1200, price: 960 })] })
  const r = previewDefault([p], { mode: 'PERCENT', value: -10 }, { now, isLive: () => false })
  assert.equal(r.changes, 1)
  assert.equal(r.planned[0].plan.product.price, 900)
  assert.deepEqual(r.planned[0].plan.variants, [{ id: 'v1', price: 900 }, { id: 'v2', price: 1080 }])
})

test('planReprice: an option\'s own special price is kept when the product has no sale (the sync writes the same)', () => {
  const now = new Date('2026-12-08T06:00:00Z')
  const product = { price: 500, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null, darazPrice: 500, darazSalePrice: null }
  const options = [
    variant({ id: 'S', darazPrice: 500, darazRegularPrice: 500, price: 500 }),
    variant({ id: 'L', darazPrice: 700, darazRegularPrice: 900, price: 700 }),
  ]
  const plan = planReprice(product, options, { mode: 'PERCENT', value: -10 }, now)
  assert.equal(plan.product.price, 450)
  assert.deepEqual(plan.variants, [{ id: 'S', price: 450 }, { id: 'L', price: 630 }], 'L from its special 700, not its regular 900 (810)')
  // Already where the sync put it: a rule save changes nothing.
  const settled = planReprice({ ...product, price: 450 }, [{ ...options[0], price: 450 }, { ...options[1], price: 630 }], { mode: 'PERCENT', value: -10 }, now)
  assert.equal(settled.changed, false)
})

test('planReprice: a product with no sale moves with its options before any regular price is stored', () => {
  const now = new Date('2026-12-08T06:00:00Z')
  const product = { price: 1000, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null, darazPrice: 1000, darazSalePrice: null }
  const options = [
    variant({ id: 'v1', darazPrice: 1000, darazRegularPrice: null, price: 1000 }),
    variant({ id: 'v2', darazPrice: 1400, darazRegularPrice: undefined, price: 1400 }),
  ]
  const plan = planReprice(product, options, { mode: 'PERCENT', value: 10 }, now)
  assert.equal(plan.product.price, 1100)
  assert.deepEqual(plan.variants, [{ id: 'v1', price: 1100 }, { id: 'v2', price: 1540 }])
})
