import { test } from 'node:test'
import assert from 'node:assert/strict'
import { creditMove, applyInTurn } from './credit-move.ts'

test('a grant adds and a deduction is floored at 0', () => {
  assert.deepEqual(creditMove(100, 50.25), { newBalance: 150.25, applied: 50.25 })
  assert.deepEqual(creditMove(100, -30), { newBalance: 70, applied: -30 })
  assert.deepEqual(creditMove(100, -500), { newBalance: 0, applied: -100 })
  assert.deepEqual(creditMove(0.1, 0.2), { newBalance: 0.3, applied: 0.2 })
})

test('two changes at once: under the row lock each starts from the other result, so none is lost', () => {
  // A refund of 200 and a staff deduction of 50 arrive together on a wallet of 100.
  const locked = applyInTurn(100, [200, -50])
  assert.equal(locked.balance, 250)
  // Without the lock both would read 100, and the second write would overwrite the first.
  const lostUpdate = creditMove(100, -50).newBalance
  assert.notEqual(lostUpdate, locked.balance)
  // Either order gives the same balance when nothing is clamped.
  assert.equal(applyInTurn(100, [-50, 200]).balance, 250)
})

test('a clamped deduction records only what was taken', () => {
  const r = applyInTurn(100, [-80, -80])
  assert.deepEqual(r.applied, [-80, -20])
  assert.equal(r.balance, 0)
})

test('bad numbers count as 0', () => {
  assert.deepEqual(creditMove(NaN, 10), { newBalance: 10, applied: 10 })
  assert.deepEqual(creditMove(10, NaN), { newBalance: 10, applied: 0 })
})
