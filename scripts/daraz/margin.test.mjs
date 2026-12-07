// The margin over Daraz: the house shop's website price is the Daraz price plus a default or a
// product's own rule. Pure: the sync, the admin API and the edit page's preview all use it.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AMOUNT_MAX, PERCENT_MIN, PERCENT_MAX,
  parseRule, parseDefault, ruleOfRow, effectiveRule, underMargin, priceWith, applyMargin, visible, compare, defaultText,
} from './margin.mjs'
import * as catalogRules from './catalog-rules.mjs'

const SAME = { mode: 'SAME', value: 0, own: false }
const pct = value => ({ mode: 'PERCENT', value, own: false })
const amt = value => ({ mode: 'AMOUNT', value, own: false })

const mapped = (over = {}) => ({
  sku: 'DZ-9900000501', name: 'Invented Kettle', price: 1000, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null,
  stock: 5, options: [], variants: [], ...over,
})

// ── Parsing ──────────────────────────────────────────────────────────────────

test('the bounds are the plan\'s, and the percent bounds are the vendor rule\'s', () => {
  assert.equal(AMOUNT_MAX, 100000)
  assert.deepEqual([PERCENT_MIN, PERCENT_MAX], [-50, 100])
  assert.deepEqual([catalogRules.PERCENT_MIN, catalogRules.PERCENT_MAX], [PERCENT_MIN, PERCENT_MAX])
})

test('parseRule: DEFAULT is no rule; SAME and MANUAL carry 0; AMOUNT and PERCENT are checked', () => {
  assert.deepEqual(parseRule('DEFAULT', 55), { rule: null })
  assert.deepEqual(parseRule('SAME', 12), { rule: { mode: 'SAME', value: 0 } })
  assert.deepEqual(parseRule('MANUAL', undefined), { rule: { mode: 'MANUAL', value: 0 } })
  assert.deepEqual(parseRule('AMOUNT', -250), { rule: { mode: 'AMOUNT', value: -250 } })
  assert.deepEqual(parseRule('AMOUNT', '100000'), { rule: { mode: 'AMOUNT', value: 100000 } })
  assert.deepEqual(parseRule('PERCENT', '12.345'), { rule: { mode: 'PERCENT', value: 12.3 } })
  assert.deepEqual(parseRule('PERCENT', -50), { rule: { mode: 'PERCENT', value: -50 } })
})

test('parseRule refuses what is out of range, not a number, not whole rupees, or no mode at all', () => {
  for (const [mode, value] of [
    ['AMOUNT', 100001], ['AMOUNT', -100001], ['AMOUNT', 10.5], ['AMOUNT', 'ten'], ['AMOUNT', ''], ['AMOUNT', null],
    ['PERCENT', 100.1], ['PERCENT', -51], ['PERCENT', 'x'], ['PERCENT', NaN], ['PERCENT', Infinity],
    ['NONE', 0], ['', 0], [undefined, 0], ['percent', 5],
  ]) {
    const out = parseRule(mode, value)
    assert.equal(typeof out.error, 'string', `${mode} ${value}`)
    assert.equal(out.rule, undefined)
  }
})

test('parseDefault: NONE, AMOUNT or PERCENT; product-only modes are refused', () => {
  assert.deepEqual(parseDefault('NONE', 40), { mode: 'NONE', value: 0 })
  assert.deepEqual(parseDefault('AMOUNT', '50'), { mode: 'AMOUNT', value: 50 })
  assert.deepEqual(parseDefault('PERCENT', 10), { mode: 'PERCENT', value: 10 })
  for (const [mode, value] of [['SAME', 0], ['MANUAL', 0], ['DEFAULT', 0], ['PERCENT', 101], ['AMOUNT', 0.5], [null, 0]]) {
    assert.equal(typeof parseDefault(mode, value).error, 'string', `${mode} ${value}`)
  }
})

test('ruleOfRow reads a stored rule and treats anything unreadable as no rule', () => {
  assert.equal(ruleOfRow(null, null), null)
  assert.deepEqual(ruleOfRow('PERCENT', 10), { mode: 'PERCENT', value: 10 })
  assert.deepEqual(ruleOfRow('MANUAL', null), { mode: 'MANUAL', value: 0 })
  assert.equal(ruleOfRow('PERCENT', 900), null)
  assert.equal(ruleOfRow('BOGUS', 1), null)
})

// ── Which rule applies ───────────────────────────────────────────────────────

test('a product\'s own rule replaces the shop default; no rule follows the default', () => {
  assert.deepEqual(effectiveRule({ mode: 'AMOUNT', value: 50 }, { mode: 'PERCENT', value: 10 }), { mode: 'AMOUNT', value: 50, own: true })
  assert.deepEqual(effectiveRule({ mode: 'SAME', value: 0 }, { mode: 'PERCENT', value: 10 }), { mode: 'SAME', value: 0, own: true })
  assert.deepEqual(effectiveRule({ mode: 'MANUAL', value: 0 }, { mode: 'PERCENT', value: 10 }), { mode: 'MANUAL', value: 0, own: true })
  assert.deepEqual(effectiveRule(null, { mode: 'PERCENT', value: 10 }), { mode: 'PERCENT', value: 10, own: false })
})

test('NONE, a zero value, or no default at all is SAME', () => {
  assert.deepEqual(effectiveRule(null, { mode: 'NONE', value: 0 }), SAME)
  assert.deepEqual(effectiveRule(null, { mode: 'AMOUNT', value: 0 }), SAME)
  assert.deepEqual(effectiveRule(null, undefined), SAME)
  assert.deepEqual(effectiveRule({ mode: 'PERCENT', value: 0 }, { mode: 'AMOUNT', value: 50 }), { mode: 'SAME', value: 0, own: true })
})

test('underMargin is true only for a non-zero amount or percent', () => {
  assert.equal(underMargin(pct(10)), true)
  assert.equal(underMargin(amt(-5)), true)
  assert.equal(underMargin(pct(0)), false)
  assert.equal(underMargin(SAME), false)
  assert.equal(underMargin({ mode: 'MANUAL', value: 0, own: true }), false)
  assert.equal(underMargin(null), false)
})

// ── The maths ────────────────────────────────────────────────────────────────

test('plus ten percent on 1000 is 1100, on the sale price too; minus ten on 999 is 899', () => {
  assert.deepEqual(priceWith(pct(10), { price: 1000, salePrice: 800, variants: [] }), { price: 1100, salePrice: 880, variants: [] })
  assert.deepEqual(priceWith(pct(-10), { price: 999, salePrice: null, variants: [] }), { price: 899, salePrice: null, variants: [] })
})

test('an amount is added in whole rupees', () => {
  assert.deepEqual(priceWith(amt(150), { price: 1000, salePrice: 899, variants: [] }), { price: 1150, salePrice: 1049, variants: [] })
  assert.deepEqual(priceWith(amt(-100), { price: 1000.4, salePrice: null, variants: [] }), { price: 900, salePrice: null, variants: [] })
})

test('a price never falls below 1, and a sale that is no longer below the price is dropped', () => {
  assert.deepEqual(priceWith(amt(-5000), { price: 1000, salePrice: 900, variants: [] }), { price: 1, salePrice: null, variants: [] })
  assert.deepEqual(priceWith(pct(-50), { price: 2, salePrice: 1, variants: [] }), { price: 1, salePrice: null, variants: [] })
  // Rounding alone: 1000 and 999 less half are 500 and 500 (499.5 rounds up).
  assert.deepEqual(priceWith(pct(-50), { price: 1000, salePrice: 999, variants: [] }), { price: 500, salePrice: null, variants: [] })
})

test('SAME gives the Daraz figures back; MANUAL gives nothing', () => {
  assert.deepEqual(priceWith(SAME, { price: 1000, salePrice: 800, variants: [{ key: 'a', price: 800 }] }), { price: 1000, salePrice: 800, variants: [{ key: 'a', price: null }] })
  assert.equal(priceWith({ mode: 'MANUAL', value: 0, own: true }, { price: 1000, salePrice: null, variants: [] }), null)
})

test('variant prices: each priced by the rule, all null when every one equals the product\'s visible price', () => {
  const daraz = { price: 1000, salePrice: 800, variants: [{ key: 'a', price: 800 }, { key: 'b', price: 950 }] }
  assert.deepEqual(priceWith(pct(10), daraz).variants, [{ key: 'a', price: 880 }, { key: 'b', price: 1045 }])
  const flat = { price: 1000, salePrice: 800, variants: [{ key: 'a', price: 800 }, { key: 'b', price: 800 }] }
  assert.deepEqual(priceWith(pct(10), flat).variants, [{ key: 'a', price: null }, { key: 'b', price: null }])
  // Clamping can make different Daraz prices equal: they collapse too.
  const tiny = { price: 5, salePrice: null, variants: [{ key: 'a', price: 5 }, { key: 'b', price: 6 }] }
  assert.deepEqual(priceWith(amt(-100), tiny), { price: 1, salePrice: null, variants: [{ key: 'a', price: null }, { key: 'b', price: null }] })
})

test('applyMargin hands SAME and MANUAL back as the same object', () => {
  const m = mapped()
  assert.equal(applyMargin(m, SAME), m)
  assert.equal(applyMargin(m, { mode: 'MANUAL', value: 0, own: true }), m)
})

test('applyMargin prices a mapped product and its variants, and leaves the input alone', () => {
  const m = mapped({
    price: 1000, salePrice: 800, salePriceExpiresAt: new Date('2026-12-20T00:00:00Z'),
    variants: [{ sku: 'DZ-1', title: 'Red', price: 800, stock: 1 }, { sku: 'DZ-2', title: 'Blue', price: 900, stock: 2 }],
  })
  const before = JSON.stringify(m)
  const out = applyMargin(m, pct(10))
  assert.equal(JSON.stringify(m), before)
  assert.deepEqual([out.price, out.salePrice, out.variants.map(v => v.price)], [1100, 880, [880, 990]])
  assert.deepEqual(out.salePriceExpiresAt, m.salePriceExpiresAt, 'a sale that remains keeps its dates')
  assert.deepEqual(out.variants.map(v => v.title), ['Red', 'Blue'])
})

test('applyMargin drops a sale with its dates, and variants with no price of their own keep none', () => {
  const m = mapped({
    price: 1000, salePrice: 900, salePriceStartsAt: new Date('2026-12-01T00:00:00Z'), salePriceExpiresAt: new Date('2026-12-20T00:00:00Z'),
    variants: [{ sku: 'DZ-1', price: null }, { sku: 'DZ-2', price: null }],
  })
  const out = applyMargin(m, amt(-2000))
  assert.deepEqual([out.price, out.salePrice, out.salePriceStartsAt, out.salePriceExpiresAt], [1, null, null, null])
  assert.deepEqual(out.variants.map(v => v.price), [null, null])
  assert.deepEqual(applyMargin(mapped({ variants: [{ sku: 'DZ-1', price: null }] }), pct(10)).variants.map(v => v.price), [null])
})

test('applyMargin and priceWith agree on the same Daraz figures', () => {
  const cases = [
    mapped({ price: 1000, salePrice: 800, variants: [{ sku: 'a', price: 800 }, { sku: 'b', price: 950 }] }),
    mapped({ price: 999, salePrice: 998, variants: [{ sku: 'a', price: 998 }, { sku: 'b', price: 999 }] }),
    mapped({ price: 5, salePrice: null, variants: [{ sku: 'a', price: 5 }, { sku: 'b', price: 6 }] }),
    mapped({ price: 1234, salePrice: null, variants: [{ sku: 'a', price: null }, { sku: 'b', price: null }] }),
  ]
  for (const rule of [pct(10), pct(-50), pct(33.3), amt(75), amt(-997), amt(-100000)]) {
    for (const m of cases) {
      const out = applyMargin(m, rule)
      const w = priceWith(rule, { price: m.price, salePrice: m.salePrice, variants: m.variants.map(v => ({ key: v.sku, price: v.price ?? visible(m) })) })
      assert.deepEqual([out.price, out.salePrice, out.variants.map(v => v.price)], [w.price, w.salePrice, w.variants.map(v => v.price)], `${rule.mode} ${rule.value} on ${m.price}`)
    }
  }
})

// ── Showing it ───────────────────────────────────────────────────────────────

test('visible is the sale price when it is set and below the price', () => {
  assert.equal(visible({ price: 1000, salePrice: 800 }), 800)
  assert.equal(visible({ price: 1000, salePrice: null }), 1000)
  assert.equal(visible({ price: 1000, salePrice: 1000 }), 1000)
  assert.equal(visible({ price: null, salePrice: null }), null)
})

test('compare: site against Daraz in rupees and percent, with a status', () => {
  assert.deepEqual(compare(1000, 1100), { diff: 100, percent: 10, status: 'higher' })
  assert.deepEqual(compare(1000, 900), { diff: -100, percent: -10, status: 'lower' })
  assert.deepEqual(compare(1000, 1000), { diff: 0, percent: 0, status: 'same' })
  assert.deepEqual(compare(3, 4), { diff: 1, percent: 33.3, status: 'higher' })
  assert.equal(compare(null, 1000), null)
  assert.equal(compare(1000, undefined), null)
})

test('defaultText names the default for the run summary', () => {
  assert.equal(defaultText({ mode: 'NONE', value: 0 }), 'none')
  assert.equal(defaultText({ mode: 'PERCENT', value: 10 }), '+10%')
  assert.equal(defaultText({ mode: 'PERCENT', value: -7.5 }), '-7.5%')
  assert.equal(defaultText({ mode: 'AMOUNT', value: 50 }), '+Rs 50')
  assert.equal(defaultText({ mode: 'AMOUNT', value: -50 }), '-Rs 50')
})
