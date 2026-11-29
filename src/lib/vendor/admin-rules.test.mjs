import test from 'node:test'
import assert from 'node:assert/strict'
import { nextStatus } from './admin-rules.ts'

const step = (status, action, isPlatform = false) => nextStatus({ status, isPlatform }, action)

test('a pending application can be approved or rejected', () => {
  assert.equal(step('PENDING', 'approve'), 'ACTIVE')
  assert.equal(step('PENDING', 'reject'), 'REJECTED')
})

test('an active vendor can be suspended, and a suspended one reinstated', () => {
  assert.equal(step('ACTIVE', 'suspend'), 'SUSPENDED')
  assert.equal(step('SUSPENDED', 'reinstate'), 'ACTIVE')
})

test('a rejected application can still be approved later', () => {
  assert.equal(step('REJECTED', 'approve'), 'ACTIVE')
})

test('moves that make no sense are refused', () => {
  assert.equal(step('ACTIVE', 'approve'), null)
  assert.equal(step('ACTIVE', 'reject'), null)
  assert.equal(step('ACTIVE', 'reinstate'), null)
  assert.equal(step('PENDING', 'suspend'), null)
  assert.equal(step('PENDING', 'reinstate'), null)
  assert.equal(step('SUSPENDED', 'approve'), null)
  assert.equal(step('SUSPENDED', 'suspend'), null)
  assert.equal(step('REJECTED', 'reject'), null)
  assert.equal(step('REJECTED', 'suspend'), null)
})

test('an unknown action is refused', () => {
  assert.equal(step('PENDING', 'delete'), null)
})

test('the platform\'s own vendor can never be suspended or rejected', () => {
  assert.equal(step('ACTIVE', 'suspend', true), null)
  assert.equal(step('PENDING', 'reject', true), null)
})
