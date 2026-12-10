import { test } from 'node:test'
import assert from 'node:assert/strict'
import { khaltiOrderPaid, esewaCallbackSignsResult } from './payment-match.ts'

test('a Khalti payment marks an order paid only with its own pidx and exactly its total', () => {
  const order = { transactionId: 'pidx-A', total: 1499.5 }
  assert.equal(khaltiOrderPaid(order, 'pidx-A', 149950), true)
  // another payment's pidx (e.g. a Rs 100 wallet top-up) against this order
  assert.equal(khaltiOrderPaid(order, 'pidx-B', 149950), false)
  assert.equal(khaltiOrderPaid(order, 'pidx-A', 10000), false)
  assert.equal(khaltiOrderPaid({ transactionId: null, total: 100 }, 'pidx-A', 10000), false)
  assert.equal(khaltiOrderPaid(order, 'pidx-A', undefined), false)
})

test("an eSewa callback counts only when eSewa's signature covers the result", () => {
  // eSewa's real callbacks sign the status and its transaction code
  assert.equal(esewaCallbackSignsResult('transaction_code,status,total_amount,transaction_uuid,product_code,signed_field_names'), true)
  // our own form's signature string, replayed as a callback, covers neither
  assert.equal(esewaCallbackSignsResult('total_amount,transaction_uuid,product_code'), false)
  assert.equal(esewaCallbackSignsResult('status,total_amount,transaction_uuid,product_code'), false)
  assert.equal(esewaCallbackSignsResult(undefined), false)
})

test('a gateway amount with a thousands comma reads as the number', async () => {
  const { gatewayAmount } = await import('./payment-match.ts')
  assert.equal(gatewayAmount('1,000.0'), 1000)
  assert.equal(gatewayAmount('12,345.50'), 12345.5)
  assert.equal(gatewayAmount(499), 499)
  assert.ok(Number.isNaN(gatewayAmount('')))
  assert.ok(Number.isNaN(gatewayAmount(null)))
})
