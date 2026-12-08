import test from 'node:test'
import assert from 'node:assert/strict'
import {
  EXAMPLE_PRICES, SELLER_DEFAULT_KEY, asDefault, newShopRule, parseDefaultPercent, parseSellerDefault, parseShopRule, priceUnder, ruleWords,
  shopRuleColumns, shopRuleOfRow, workedExample,
} from './shop-rule.mjs'
import { applyMargin, effectiveRule } from './margin.mjs'
import { applyPriceRule } from './catalog-rules.mjs'

const row = (over = {}) => ({ priceRule: null, pricePercent: 0, priceAmount: null, ...over })

test('a shop that was never given a rule reads as its old percent, marked legacy', () => {
  assert.deepEqual(shopRuleOfRow(row()), { mode: 'SAME', value: 0, legacy: true })
  assert.deepEqual(shopRuleOfRow(row({ pricePercent: -5 })), { mode: 'PERCENT', value: -5, legacy: true })
  assert.deepEqual(shopRuleOfRow(row({ pricePercent: 12.5 })), { mode: 'PERCENT', value: 12.5, legacy: true })
  // A rule name nobody wrote is not a rule: the shop keeps its percent.
  assert.deepEqual(shopRuleOfRow(row({ priceRule: 'MANUAL', pricePercent: -5 })), { mode: 'PERCENT', value: -5, legacy: true })
  assert.deepEqual(shopRuleOfRow(null), { mode: 'SAME', value: 0, legacy: true })
})

test('a stored rule is read from its own column, and a zero or broken value is Same as Daraz', () => {
  assert.deepEqual(shopRuleOfRow(row({ priceRule: 'PERCENT', pricePercent: -8 })), { mode: 'PERCENT', value: -8, legacy: false })
  assert.deepEqual(shopRuleOfRow(row({ priceRule: 'AMOUNT', priceAmount: -50, pricePercent: 0 })), { mode: 'AMOUNT', value: -50, legacy: false })
  assert.deepEqual(shopRuleOfRow(row({ priceRule: 'SAME', pricePercent: -5 })), { mode: 'SAME', value: 0, legacy: false })
  assert.deepEqual(shopRuleOfRow(row({ priceRule: 'PERCENT', pricePercent: 0 })), { mode: 'SAME', value: 0, legacy: false })
  assert.deepEqual(shopRuleOfRow(row({ priceRule: 'AMOUNT', priceAmount: null })), { mode: 'SAME', value: 0, legacy: false })
  assert.deepEqual(shopRuleOfRow(row({ priceRule: 'PERCENT', pricePercent: 500 })), { mode: 'SAME', value: 0, legacy: false })
  assert.deepEqual(shopRuleOfRow(row({ priceRule: 'AMOUNT', priceAmount: 12.5 })), { mode: 'SAME', value: 0, legacy: false })
})

test('what a seller chooses is held to the bounds of the house margin', () => {
  assert.deepEqual(parseShopRule('PERCENT', -8), { rule: { mode: 'PERCENT', value: -8 } })
  assert.deepEqual(parseShopRule('PERCENT', '12.34'), { rule: { mode: 'PERCENT', value: 12.3 } })
  assert.deepEqual(parseShopRule('AMOUNT', -50), { rule: { mode: 'AMOUNT', value: -50 } })
  assert.deepEqual(parseShopRule('SAME', 99), { rule: { mode: 'SAME', value: 0 } })
  assert.deepEqual(parseShopRule('PERCENT', 0), { rule: { mode: 'SAME', value: 0 } })
  assert.deepEqual(parseShopRule('AMOUNT', 0), { rule: { mode: 'SAME', value: 0 } })
  for (const [mode, value] of [['PERCENT', -50.1], ['PERCENT', 100.1], ['PERCENT', 'x'], ['AMOUNT', 100001], ['AMOUNT', -100001], ['AMOUNT', 1.5], ['AMOUNT', null]]) {
    assert.ok(parseShopRule(mode, value).error, `${mode} ${value}`)
  }
  // A shop has no "shop default" above it and is never "set by hand" as a whole.
  for (const mode of ['DEFAULT', 'MANUAL', 'NONE', undefined, '']) assert.ok(parseShopRule(mode, 5).error, String(mode))
})

test('a rule and its columns round-trip, and the percent column never holds a percent that is not in force', () => {
  for (const rule of [{ mode: 'SAME', value: 0 }, { mode: 'PERCENT', value: -8 }, { mode: 'PERCENT', value: 12.5 }, { mode: 'AMOUNT', value: -50 }, { mode: 'AMOUNT', value: 300 }]) {
    const columns = shopRuleColumns(rule)
    assert.deepEqual(shopRuleOfRow(columns), { ...rule, legacy: false })
    if (rule.mode !== 'PERCENT') assert.equal(columns.pricePercent, 0)
  }
  assert.deepEqual(shopRuleColumns({ mode: 'PERCENT', value: -8 }), { priceRule: 'PERCENT', pricePercent: -8, priceAmount: null })
  assert.deepEqual(shopRuleColumns({ mode: 'AMOUNT', value: -50 }), { priceRule: 'AMOUNT', pricePercent: 0, priceAmount: -50 })
  assert.deepEqual(shopRuleColumns({ mode: 'SAME', value: 0 }), { priceRule: 'SAME', pricePercent: 0, priceAmount: null })
})

test('a shop\'s rule is the default its products follow', () => {
  assert.deepEqual(asDefault({ mode: 'SAME', value: 0 }), { mode: 'NONE', value: 0 })
  assert.deepEqual(asDefault({ mode: 'PERCENT', value: -8 }), { mode: 'PERCENT', value: -8 })
  assert.deepEqual(asDefault({ mode: 'AMOUNT', value: 40 }), { mode: 'AMOUNT', value: 40 })
  assert.deepEqual(asDefault(null), { mode: 'NONE', value: 0 })
  assert.deepEqual(effectiveRule(null, asDefault({ mode: 'AMOUNT', value: -50 })), { mode: 'AMOUNT', value: -50, own: false })
})

test('the rule in plain words', () => {
  assert.equal(ruleWords({ mode: 'SAME', value: 0 }), 'Same as Daraz')
  assert.equal(ruleWords({ mode: 'PERCENT', value: 0 }), 'Same as Daraz')
  assert.equal(ruleWords({ mode: 'PERCENT', value: -8 }), '8% below Daraz')
  assert.equal(ruleWords({ mode: 'PERCENT', value: 12.5 }), '12.5% above Daraz')
  assert.equal(ruleWords({ mode: 'AMOUNT', value: -1500 }), 'Rs 1,500 below Daraz')
  assert.equal(ruleWords({ mode: 'AMOUNT', value: 20 }), 'Rs 20 above Daraz')
  assert.equal(ruleWords({ mode: 'MANUAL', value: 0 }), 'Price set by you')
  assert.equal(ruleWords(null), 'Same as Daraz')
})

test('the worked example is the price the catalog job writes', () => {
  // The owner's own example: 8% below turns Rs 130 into Rs 120.
  assert.equal(workedExample({ mode: 'PERCENT', value: -8 }), 'Daraz Rs 130 → your price here Rs 120')
  assert.equal(workedExample({ mode: 'SAME', value: 0 }), 'Daraz Rs 130 → your price here Rs 130')
  assert.equal(workedExample({ mode: 'AMOUNT', value: -10 }, 1000), 'Daraz Rs 1,000 → your price here Rs 990')
  assert.equal(workedExample({ mode: 'PERCENT', value: 10 }, 130, 'price on Bala Pasa'), 'Daraz Rs 130 → price on Bala Pasa Rs 143')
  assert.equal(priceUnder({ mode: 'AMOUNT', value: -500 }, 130), 1, 'never below Rs 1')
  assert.deepEqual(EXAMPLE_PRICES, [130, 1000])
  const mapped = price => ({ sku: 'DZ-1', price, salePrice: null, variants: [] })
  for (const price of [1, 130, 999, 1000, 12345]) {
    for (const value of [-50, -12.5, -8, -0.1, 0.1, 7.3, 100]) {
      const rule = { mode: 'PERCENT', value }
      assert.equal(priceUnder(rule, price), applyMargin(mapped(price), effectiveRule(null, asDefault(rule))).price, `${price} ${value}%`)
      // And the old percent path gives the same product price, so a shop that re-saves its percent moves nothing.
      assert.equal(priceUnder(rule, price), applyPriceRule(mapped(price), value).price, `${price} ${value}% (old path)`)
    }
    for (const value of [-100000, -500, -1, 1, 250]) {
      const rule = { mode: 'AMOUNT', value }
      assert.equal(priceUnder(rule, price), applyMargin(mapped(price), effectiveRule(null, asDefault(rule))).price, `${price} Rs ${value}`)
    }
  }
})

test('the platform default: stored as a percent, 0 until an admin sets one', () => {
  assert.equal(SELLER_DEFAULT_KEY, 'VENDOR_PRICE_DEFAULT')
  for (const raw of [undefined, null, '', 'not json', '[]', '{}', '{"percent":"x"}', '{"percent":500}', '7']) assert.equal(parseSellerDefault(raw), 0, String(raw))
  assert.equal(parseSellerDefault('{"percent":-8}'), -8)
  assert.equal(parseSellerDefault('{"percent":12.5}'), 12.5)
  assert.deepEqual(parseDefaultPercent(-8), { percent: -8, value: '{"percent":-8}' })
  assert.deepEqual(parseDefaultPercent('0'), { percent: 0, value: '{"percent":0}' })
  assert.equal(parseSellerDefault(parseDefaultPercent('7.25').value), 7.3)
  for (const bad of [-51, 101, 'x', null, undefined, '']) assert.ok(parseDefaultPercent(bad).error, String(bad))
})

test('a new shop starts on the platform default; with none it starts the same as Daraz', () => {
  assert.deepEqual(newShopRule(-8), { mode: 'PERCENT', value: -8 })
  assert.deepEqual(newShopRule(0), { mode: 'SAME', value: 0 })
  assert.deepEqual(newShopRule(undefined), { mode: 'SAME', value: 0 })
  assert.deepEqual(newShopRule(900), { mode: 'SAME', value: 0 })
  assert.deepEqual(shopRuleColumns(newShopRule(-8)), { priceRule: 'PERCENT', pricePercent: -8, priceAmount: null })
  assert.deepEqual(shopRuleColumns(newShopRule(0)), { priceRule: 'SAME', pricePercent: 0, priceAmount: null })
})
