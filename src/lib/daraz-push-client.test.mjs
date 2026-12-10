import { test } from 'node:test'
import assert from 'node:assert/strict'
import { followsMargin, darazSyncOutcome } from './daraz-push-client.ts'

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

test('a full Daraz update is a success with one line per shop', () => {
  assert.deepEqual(darazSyncOutcome(true, { summary: 'TrendWave: NPR 799 | Bala Pasa: NPR 799' }, 200), {
    ok: true, title: 'Price updated on Daraz', lines: ['TrendWave: NPR 799', 'Bala Pasa: NPR 799'],
  })
})

test('a partial Daraz update is a failure that keeps the per-shop lines', () => {
  assert.deepEqual(darazSyncOutcome(false, { summary: 'TrendWave: NPR 799 | Bala Pasa: refused' }, 502), {
    ok: false, title: 'Daraz was not fully updated', lines: ['TrendWave: NPR 799', 'Bala Pasa: refused'],
  })
})

test('an error without a summary says why, or the HTTP status', () => {
  assert.deepEqual(darazSyncOutcome(false, { error: 'Token expired' }, 401), {
    ok: false, title: 'Daraz was not updated', lines: ['Token expired'],
  })
  assert.deepEqual(darazSyncOutcome(false, {}, 500), { ok: false, title: 'Daraz was not updated', lines: ['HTTP 500'] })
})
