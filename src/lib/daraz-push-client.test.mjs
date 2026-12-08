import { test } from 'node:test'
import assert from 'node:assert/strict'
import { followsMargin } from './daraz-push-client.ts'

const NONE = { mode: 'NONE', value: 0 }
const PLUS10 = { mode: 'PERCENT', value: 10 }

test('a product with no rule of its own follows the shop default margin', () => {
  // The products list's PATCH answer carries priceRule and priceRuleValue; a row without them has no rule.
  assert.equal(followsMargin({ priceRule: null, priceRuleValue: null }, PLUS10), true)
  assert.equal(followsMargin({}, PLUS10), true)
  assert.equal(followsMargin({}, { mode: 'AMOUNT', value: -50 }), true)
  assert.equal(followsMargin({}, NONE), false)
  assert.equal(followsMargin({}, { mode: 'PERCENT', value: 0 }), false)
})

test('a product\'s own rule replaces the default', () => {
  assert.equal(followsMargin({ priceRule: 'AMOUNT', priceRuleValue: 100 }, NONE), true)
  assert.equal(followsMargin({ priceRule: 'PERCENT', priceRuleValue: -5 }, NONE), true)
  // Same as Daraz and Manual are not margins: the question may be asked, as the push route allows them.
  assert.equal(followsMargin({ priceRule: 'SAME', priceRuleValue: 0 }, PLUS10), false)
  assert.equal(followsMargin({ priceRule: 'MANUAL', priceRuleValue: null }, PLUS10), false)
  assert.equal(followsMargin({ priceRule: 'PERCENT', priceRuleValue: 0 }, PLUS10), false)
})
