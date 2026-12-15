import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tokenVersion, sessionStale } from './session-version.ts'

test('tokens without sv count as version 0', () => {
  assert.equal(tokenVersion(undefined), 0)
  assert.equal(tokenVersion('3'), 0)
  assert.equal(tokenVersion(-1), 0)
  assert.equal(tokenVersion(1.5), 0)
  assert.equal(tokenVersion(2), 2)
})

test('a token older than the account version is stale', () => {
  assert.equal(sessionStale(undefined, 0), false, 'old tokens keep working until a bump')
  assert.equal(sessionStale(undefined, 1), true)
  assert.equal(sessionStale(1, 1), false)
  assert.equal(sessionStale(1, 2), true)
  assert.equal(sessionStale(3, 2), false)
})
