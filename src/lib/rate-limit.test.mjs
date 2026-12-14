import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickClientIp } from './rate-limit.ts'

test('the address nginx sets (X-Real-IP) wins over a forwarded list the client can forge', () => {
  assert.equal(pickClientIp('203.0.113.7', '1.2.3.4, 203.0.113.7'), '203.0.113.7')
  assert.equal(pickClientIp('  203.0.113.7 ', '1.2.3.4'), '203.0.113.7')
})

test('without X-Real-IP, the last forwarded entry: the one nginx appended', () => {
  assert.equal(pickClientIp(null, '1.2.3.4, 5.6.7.8, 203.0.113.7'), '203.0.113.7')
  assert.equal(pickClientIp('', '1.2.3.4,203.0.113.7'), '203.0.113.7')
  assert.equal(pickClientIp('   ', ' 203.0.113.7 '), '203.0.113.7')
})

test('spaces and empty entries are skipped', () => {
  assert.equal(pickClientIp(null, '1.2.3.4, 203.0.113.7, , '), '203.0.113.7')
  assert.equal(pickClientIp(null, ' , ,'), 'unknown')
})

test('neither header gives unknown', () => {
  assert.equal(pickClientIp(null, null), 'unknown')
  assert.equal(pickClientIp(undefined, undefined), 'unknown')
  assert.equal(pickClientIp('', ''), 'unknown')
})
