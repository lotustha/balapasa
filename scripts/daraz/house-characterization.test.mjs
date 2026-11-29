// Pins what TrendWave's daily sync does today, before the catalog job is generalized to other shops.
// The catalog, the site rows and the flag rows are invented (item ids 99000xxxxx). The golden file was
// written once from the untouched map.mjs, families.mjs, plan-sync.mjs, flags.mjs and limitSitePlan;
// a mismatch from then on means the code changed TrendWave's sync, not that the golden file is stale.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mergeFamilies } from './families.mjs'
import { mapProduct } from './map.mjs'
import { planSync } from './plan-sync.mjs'
import { chooseFlags } from './flags.mjs'
import { CONTROL_DEFAULTS, limitSitePlan } from './controls.mjs'

const NOW = new Date('2026-12-01T00:00:00Z')
const file = name => new URL(`./fixtures/${name}`, import.meta.url)
const read = name => JSON.parse(readFileSync(file(name), 'utf8'))
const plain = value => JSON.parse(JSON.stringify(value))

const raw = read('catalog-raw.json').products
const existing = read('site-existing.json')

// The same composition as daily-sync.mjs: merge families, map, drop what cannot be sold, plan, apply the switches.
const mapped = mergeFamilies(raw).map(p => mapProduct(p, NOW)).filter(Boolean)
const planFor = (switches = {}, { applyHeld = false } = {}) => {
  const controls = { ...CONTROL_DEFAULTS, ...switches }
  return limitSitePlan(planSync(mapped, existing, { applyHeld, holdOver: controls.priceHoldPercent / 100 }), controls)
}

// 30 invented site rows for the homepage flags: six categories, every fifth row sold out, a spread of sales and views.
const DAY = 86_400_000
const flagRows = Array.from({ length: 30 }, (_, i) => {
  const n = i + 1
  return {
    id: `flag-p${String(n).padStart(2, '0')}`,
    sku: `DZ-${9900000100 + n}`,
    categoryId: `flag-c${n % 6}`,
    price: 1000,
    salePrice: n % 3 === 0 ? 1000 - n * 20 : null,
    viewCount: (n * 37) % 250,
    stock: n % 5 === 0 ? 0 : n,
    isNew: false,
    isFeatured: false,
    createdAt: new Date(NOW.getTime() - ((n * 7) % 30) * DAY - n * 60_000),
  }
})

const actual = plain({
  mappedSkus: mapped.map(m => m.sku),
  mapped,
  plans: {
    default: planFor(),
    applyHeld: planFor({}, { applyHeld: true }),
    pricesOff: planFor({ websitePrices: false }),
    variantsAndNewOff: planFor({ websiteVariants: false, websiteNewProducts: false }),
    hideRemovedOff: planFor({ websiteHideRemoved: false }),
  },
  flags: chooseFlags(flagRows),
})

if (process.env.UPDATE_GOLDEN === '1') writeFileSync(file('house-golden.json'), JSON.stringify(actual, null, 2) + '\n')
const golden = existsSync(file('house-golden.json')) ? read('house-golden.json') : null
const pinned = pick => {
  assert.ok(golden, 'scripts/daraz/fixtures/house-golden.json is missing')
  return pick(golden)
}

const bySku = (list, sku) => list.find(x => x.sku === sku)
const skuOf = (item, index) => `DZ-${raw.find(p => p.item_id === item).skus[index].SkuId}`
// Every `held` in a plan set to false: what is left is everything --apply-held must not touch.
const released = value => JSON.parse(JSON.stringify(value, (key, v) => (key === 'held' ? false : v)))

test('the mapped catalog of the invented shop matches the golden copy', () => {
  assert.deepEqual(actual.mappedSkus, pinned(g => g.mappedSkus))
  assert.deepEqual(actual.mapped, pinned(g => g.mapped))

  // The fixture's cases, stated outright so the golden copy is not the only witness.
  const m = sku => bySku(actual.mapped, sku)
  assert.equal(actual.mapped.length, 18)
  for (const gone of [12, 15, 16]) assert.equal(m(`DZ-${9900000000 + gone}`), undefined, `item ${gone} cannot be sold`)
  for (const member of [10, 11, 14]) assert.equal(m(`DZ-${9900000000 + member}`), undefined, `item ${member} is a variant of its family`)

  assert.equal(m('DZ-9900000001').salePrice, null)
  assert.deepEqual([m('DZ-9900000002').salePrice, m('DZ-9900000002').salePriceExpiresAt], [899, '2026-12-19T18:15:00.000Z'])
  assert.equal(m('DZ-9900000003').salePrice, null, 'a sale that ended yesterday is no sale')
  assert.deepEqual([m('DZ-9900000004').salePrice, m('DZ-9900000004').salePriceExpiresAt], [1500, null], 'a 2099 sale has no countdown')
  assert.equal(m('DZ-9900000005').salePrice, null, 'a sale starting next week is no sale yet')

  assert.deepEqual(m('DZ-9900000006').variants.map(v => v.price), [500, 700, 810], 'different prices are kept per variant, cheapest first')
  assert.deepEqual(m('DZ-9900000007').variants.map(v => v.price), [null, null, null], 'equal prices are left to the product')
  assert.deepEqual(m('DZ-9900000007').options.map(o => o.name), ['Color'])
  assert.deepEqual(m('DZ-9900000008').options.map(o => o.name), ['Variant'])

  const family = m('DZ-9900000009')
  assert.equal(family.name, 'Silicone Phone Case')
  assert.deepEqual(family.variants.map(v => v.sku), [skuOf(9900000009, 0), skuOf(9900000010, 0), skuOf(9900000011, 0)])
  assert.deepEqual(family.variants.map(v => v.title), ['Red', 'Blue', 'Green'])
  assert.deepEqual(m('DZ-9900000013').variants.map(v => v.title), ['Cool', 'Daylight'], 'the inactive first member is left out of its family')

  assert.equal(m('DZ-9900000017').brand, null)
  assert.equal(m('DZ-9900000018').slug, '-9900000018')
  const pan = m('DZ-9900000019')
  assert.deepEqual([pan.weight, pan.length, pan.width, pan.height], [2.35, 45.5, 28, null])
  assert.ok(!JSON.stringify(actual.mapped).includes('SELLER-SKU'), 'the seller SKU is never read')
})

test('the default plan matches the golden copy', () => {
  assert.deepEqual(actual.plans.default, pinned(g => g.plans.default))

  const { plan, off } = actual.plans.default
  assert.deepEqual(off, [])
  assert.deepEqual(plan.create.map(m => m.sku), ['DZ-9900000023'])
  assert.deepEqual(plan.deactivate.map(d => d.sku), ['DZ-9900000090'])
  assert.deepEqual(plan.reactivate.map(r => r.sku), ['DZ-9900000022'])
  assert.deepEqual(plan.priceChanges.map(c => [c.sku, c.changePercent, c.priceChanged, c.held]), [
    ['DZ-9900000002', 0, false, false],    // the sale date only
    ['DZ-9900000020', -40, true, true],    // held
    ['DZ-9900000021', 5, true, false],
  ])

  assert.deepEqual(plan.variantChanges.map(v => v.productSku), ['DZ-9900000024'])
  const jar = plan.variantChanges[0]
  assert.deepEqual(jar.create.map(v => v.sku), [skuOf(9900000024, 1)])
  assert.deepEqual(jar.reactivate.map(v => v.sku), [skuOf(9900000024, 2)])
  assert.deepEqual(jar.deactivate.map(v => v.sku), ['DZ-9900019001'])
  assert.deepEqual(jar.priceUpdates.map(u => [u.sku, u.old, u.new, u.held]), [[skuOf(9900000024, 3), 400, 600, true]])
  assert.equal(jar.structural, true)
})

test('--apply-held releases the 40% move and nothing else changes', () => {
  assert.deepEqual(actual.plans.applyHeld, pinned(g => g.plans.applyHeld))

  const before = actual.plans.default.plan, after = actual.plans.applyHeld.plan
  assert.equal(bySku(before.priceChanges, 'DZ-9900000020').held, true)
  assert.equal(bySku(after.priceChanges, 'DZ-9900000020').held, false)
  // The 50% variant move is held by the same threshold and is released with it; apart from `held`, the plans are one.
  assert.equal(JSON.stringify(after).includes('"held":true'), false)
  assert.deepEqual(after, released(before))
  assert.deepEqual(actual.plans.applyHeld.off, [])
})

test('with prices switched off the plan matches the golden copy', () => {
  assert.deepEqual(actual.plans.pricesOff, pinned(g => g.plans.pricesOff))

  const { plan, off } = actual.plans.pricesOff
  assert.deepEqual(off, ['prices'])
  assert.deepEqual(plan.priceChanges, [])
  assert.deepEqual(plan.variantChanges.map(v => v.priceUpdates), [[]])
  assert.deepEqual(plan.create, actual.plans.default.plan.create)
  assert.deepEqual(plan.deactivate, actual.plans.default.plan.deactivate)
  assert.deepEqual(plan.reactivate, actual.plans.default.plan.reactivate)
})

test('with variants and new products switched off the plan matches the golden copy', () => {
  assert.deepEqual(actual.plans.variantsAndNewOff, pinned(g => g.plans.variantsAndNewOff))

  const { plan, off } = actual.plans.variantsAndNewOff
  assert.deepEqual(off, ['new products', 'variant changes'])
  assert.deepEqual(plan.create, [])
  const jar = plan.variantChanges[0]
  assert.deepEqual([jar.create, jar.deactivate, jar.reactivate, jar.structural], [[], [], [], false])
  assert.equal(jar.priceUpdates.length, 1, 'a variant price is a price: it stays')
  assert.deepEqual(plan.priceChanges, actual.plans.default.plan.priceChanges)
})

test('with hiding switched off the plan matches the golden copy', () => {
  assert.deepEqual(actual.plans.hideRemovedOff, pinned(g => g.plans.hideRemovedOff))

  const { plan, off } = actual.plans.hideRemovedOff
  assert.deepEqual(off, ['hiding removed products'])
  assert.deepEqual([plan.deactivate, plan.reactivate], [[], []])
  assert.deepEqual(plan.variantChanges, actual.plans.default.plan.variantChanges)
})

test('the homepage flags match the golden copy', () => {
  assert.deepEqual(actual.flags, pinned(g => g.flags))

  const { newIds, featuredIds } = actual.flags
  assert.equal(newIds.length, 12)
  // 24 rows are in stock and 12 of them are "new"; the two-per-category cap leaves 10 of the other 12.
  assert.equal(featuredIds.length, 10)
  assert.equal(newIds.some(id => featuredIds.includes(id)), false, 'a product is never both')
  const soldOut = new Set(flagRows.filter(r => r.stock === 0).map(r => r.id))
  assert.equal([...newIds, ...featuredIds].some(id => soldOut.has(id)), false, 'sold-out products are never flagged')
  const perCategory = new Map()
  for (const id of featuredIds) {
    const c = flagRows.find(r => r.id === id).categoryId
    perCategory.set(c, (perCategory.get(c) ?? 0) + 1)
  }
  assert.ok(Math.max(...perCategory.values()) <= 2, 'at most two featured products per category')
})
