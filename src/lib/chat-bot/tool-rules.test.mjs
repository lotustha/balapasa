import { test } from 'node:test'
import assert from 'node:assert/strict'
import { orderScope, samePhone, validOrderCode } from './tool-rules.ts'

const guest = (phone) => ({ conversationId: 'c1', platform: 'web', userId: null, phone })
const member = (phone) => ({ conversationId: 'c1', platform: 'app', userId: 'u1', phone })

test('order tools ignore identifiers in the request', () => {
  // Context and code only: no phone, email or user id can be passed in.
  assert.equal(orderScope.length, 2)
  assert.deepEqual(orderScope(guest('9800000001')), { kind: 'none' })
})

test('guest needs code and phone', () => {
  assert.deepEqual(orderScope(guest('9800000001'), 'BLP-AIRP-123-0001'),
    { kind: 'code', code: 'BLP-AIRP-123-0001', userId: null, phoneDigits: '9800000001' })
  assert.deepEqual(orderScope(guest(null), 'BLP-AIRP-123-0001'), { kind: 'none' })
  assert.deepEqual(orderScope(guest('abc'), 'BLP-AIRP-123-0001'), { kind: 'none' })
  assert.deepEqual(orderScope(guest('9800000001'), 'hello there'), { kind: 'none' })
  assert.deepEqual(orderScope(guest('9800000001'), "BLP-1'; DROP-0001"), { kind: 'none' })
  assert.deepEqual(orderScope(guest('9800000001'), ''), { kind: 'none' })
  assert.deepEqual(orderScope(guest('9800000001'), 42), { kind: 'none' })
})

test('order code is matched in capitals and trimmed', () => {
  assert.deepEqual(orderScope(guest('+977 9800000001'), '  blp-airp-0007 '),
    { kind: 'code', code: 'BLP-AIRP-0007', userId: null, phoneDigits: '9800000001' })
})

test('signed-in customer', () => {
  assert.deepEqual(orderScope(member(null)), { kind: 'mine', userId: 'u1' })
  assert.deepEqual(orderScope(member('9800000001'), 'BLP-0001'),
    { kind: 'code', code: 'BLP-0001', userId: 'u1', phoneDigits: '9800000001' })
  assert.deepEqual(orderScope(member(null), 'BLP-0001'),
    { kind: 'code', code: 'BLP-0001', userId: 'u1', phoneDigits: null })
  assert.deepEqual(orderScope(member('9800000001'), 'nonsense'), { kind: 'none' })
})

test('order code format', () => {
  for (const c of ['BLP-0001', 'BLP-AIRP-123-0001', 'ORD-0042', 'BLP-WOOD-948-12345']) assert.equal(validOrderCode(c), true, c)
  for (const c of ['', 'BLP', '0001', 'BLP-1', 'blp 0001', 'BLP-0001; x', 'A'.repeat(200) + '-0001']) assert.equal(validOrderCode(c), false, c)
})

test('samePhone', () => {
  assert.equal(samePhone('+977 9800000001', '9800000001'), true)
  assert.equal(samePhone('09800000001', '9800000001'), true)
  assert.equal(samePhone('9800000001', '9800000002'), false)
  assert.equal(samePhone('001', '001'), false)
  assert.equal(samePhone(null, '9800000001'), false)
  assert.equal(samePhone('9800000001', null), false)
  assert.equal(samePhone(null, null), false)
})

import { mayView, recognisedQuote } from './tool-rules.ts'

test('mayView', () => {
  const order = { userId: 'u1', phone: '9800000001', buyerPhone: '9800000009' }
  const code = (userId, phoneDigits) => ({ kind: 'code', code: 'BLP-0001', userId, phoneDigits })
  assert.equal(mayView(code(null, null), { userId: null, phone: '9800000001', buyerPhone: null }), false)
  assert.equal(mayView(code(null, null), { userId: null, phone: null, buyerPhone: null }), false)
  assert.equal(mayView(code('u1', null), order), true)
  assert.equal(mayView({ kind: 'mine', userId: 'u1' }, order), true)
  assert.equal(mayView({ kind: 'mine', userId: 'u2' }, order), false)
  assert.equal(mayView(code('u2', null), order), false)
  assert.equal(mayView(code('u2', '9800000001'), order), true)
  assert.equal(mayView(code(null, '9800000001'), order), true)
  assert.equal(mayView(code(null, '9800000002'), order), false)
  assert.equal(mayView(code(null, '9800000009'), order), true)
  assert.equal(mayView(code(null, '9800000001'), { userId: 'u1', phone: '', buyerPhone: null }), false)
  assert.equal(mayView({ kind: 'none' }, order), false)
})

test('a quote is trusted only for a place the courier or its table knows', () => {
  assert.equal(recognisedQuote({ estimated: true, zone: 'FAR' }), false)
  assert.equal(recognisedQuote({ estimated: true, zone: 'SAME' }), true)
  assert.equal(recognisedQuote({ estimated: true, zone: 'MID' }), true)
  assert.equal(recognisedQuote({ estimated: false, zone: 'POKHARA' }), true)
  assert.equal(recognisedQuote({ estimated: true, zone: undefined }), false)
})
