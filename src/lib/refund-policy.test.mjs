import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LEGAL_DEFAULTS, fillPolicy } from './site-settings-shared.ts'

test('the refund policy fills every return-days placeholder', () => {
  const out = fillPolicy(LEGAL_DEFAULTS.refund, 10)
  assert.ok(!out.includes('{{RETURN_DAYS}}'))
  assert.ok(out.includes('within **10 days of delivery**'))
})

test('the refund policy keeps the Nepal-law terms', () => {
  const p = LEGAL_DEFAULTS.refund
  assert.match(p, /Electronic Commerce Act, 2081/)
  assert.match(p, /including VAT, \*\*and the delivery charge\*\*/)
  assert.match(p, /\*\*within 7 days\*\* of approving it/)
  assert.match(p, /sale and discounted items too/)
  assert.match(p, /Department of Commerce, Supplies and Consumer Protection/)
})
