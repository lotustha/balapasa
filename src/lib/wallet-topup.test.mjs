import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTopUpConfig, TOPUP_DEFAULTS, topUpAmountError, topUpPaidMatches } from './wallet-topup.ts'

test('off unless switched on; limits cleaned', () => {
  assert.equal(TOPUP_DEFAULTS.enabled, false)
  assert.deepEqual(parseTopUpConfig(null), TOPUP_DEFAULTS)
  assert.deepEqual(parseTopUpConfig('{bad'), TOPUP_DEFAULTS)
  assert.deepEqual(parseTopUpConfig(JSON.stringify({ enabled: true, min: 200, max: 5000 })), { enabled: true, min: 200, max: 5000 })
  // max under min, negatives, absurd values
  assert.deepEqual(parseTopUpConfig(JSON.stringify({ enabled: true, min: 5000, max: 100 })), { enabled: true, min: 5000, max: 5000 })
  assert.equal(parseTopUpConfig(JSON.stringify({ enabled: true, min: -5 })).min, 10)
  assert.equal(parseTopUpConfig(JSON.stringify({ enabled: true, max: 10_000_000 })).max, 100_000)
})

test('the amount: whole rupees within the limits, only when switched on', () => {
  const on = { enabled: true, min: 100, max: 10000 }
  assert.equal(topUpAmountError({ ...on, enabled: false }, 500), 'Wallet top-up is not available right now.')
  assert.equal(topUpAmountError(on, 500), null)
  assert.match(topUpAmountError(on, 99), /at least Rs\. 100/)
  assert.match(topUpAmountError(on, 10001), /at most Rs\. 10,000/)
  assert.match(topUpAmountError(on, 150.5), /whole rupees/)
  assert.match(topUpAmountError(on, Number.NaN), /whole rupees/)
  assert.match(topUpAmountError(on, '500'), /whole rupees/)
})

test('a payment credits only when it paid exactly the top-up amount', () => {
  assert.equal(topUpPaidMatches(500, 500), true)
  assert.equal(topUpPaidMatches(500, '500'), true)   // eSewa sends strings
  assert.equal(topUpPaidMatches(500, 499), false)
  assert.equal(topUpPaidMatches(500, 5000), false)
  assert.equal(topUpPaidMatches(500, ''), false)
  assert.equal(topUpPaidMatches(500, undefined), false)
})

test('a paid amount written with a thousands comma still matches', async () => {
  const { topUpPaidMatches } = await import('./wallet-topup.ts')
  assert.equal(topUpPaidMatches(1000, '1,000.0'), true)
  assert.equal(topUpPaidMatches(1000, '1,001.0'), false)
})

test('a top-up the gateway confirms is creditable while pending or after being marked failed, never twice', async () => {
  const { topUpCreditable } = await import('./wallet-topup.ts')
  assert.equal(topUpCreditable('PENDING'), true)
  assert.equal(topUpCreditable('FAILED'), true)
  assert.equal(topUpCreditable('PAID'), false)
})
