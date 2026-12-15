import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CODE_TTL_MS, CODE_MAX_TRIES, isCodePurpose, newCode, hashCode,
  placeholderEmail, isPlaceholderEmail, publicEmail, codeMessage, checkCode, isReservedEmail,
} from './phone-auth.ts'

const SECRET = 'test-secret-0123456789'
const PHONE = '9812345678'

test('constants', () => {
  assert.equal(CODE_TTL_MS, 600_000)
  assert.equal(CODE_MAX_TRIES, 5)
})

test('purposes', () => {
  for (const p of ['signup', 'reset', 'link']) assert.equal(isCodePurpose(p), true)
  for (const p of ['login', '', null, undefined, 3, 'SIGNUP']) assert.equal(isCodePurpose(p), false)
})

test('newCode is 6 zero-padded digits', () => {
  assert.equal(newCode(() => 0), '000000')
  assert.equal(newCode(() => 0.000042), '000042')
  assert.equal(newCode(() => 0.999999999), '999999')
  for (let i = 0; i < 50; i++) assert.match(newCode(), /^\d{6}$/)
})

test('hashCode is HMAC-SHA256 hex, bound to code, phone, purpose and secret', () => {
  const h = hashCode('123456', PHONE, 'signup', SECRET)
  assert.match(h, /^[0-9a-f]{64}$/)
  assert.equal(h, hashCode('123456', PHONE, 'signup', SECRET))
  assert.notEqual(h, hashCode('123457', PHONE, 'signup', SECRET))
  assert.notEqual(h, hashCode('123456', '9812345679', 'signup', SECRET))
  assert.notEqual(h, hashCode('123456', PHONE, 'reset', SECRET))
  assert.notEqual(h, hashCode('123456', PHONE, 'signup', 'other-secret-0123456789'))
  assert.ok(!h.includes('123456'))
})

test('placeholder email round-trip', () => {
  const e = placeholderEmail(PHONE)
  assert.equal(e, 'p9812345678@phone.invalid')
  assert.equal(isPlaceholderEmail(e), true)
  assert.equal(isPlaceholderEmail('P9812345678@PHONE.INVALID'), true)
  assert.equal(isPlaceholderEmail('a@b.com'), false)
  assert.equal(isPlaceholderEmail(null), false)
  assert.equal(isPlaceholderEmail(undefined), false)
  assert.equal(publicEmail(e), null)
  assert.equal(publicEmail('a@b.com'), 'a@b.com')
})

test('codeMessage text is exact', () => {
  assert.equal(codeMessage('123456'), 'Your Bala Pasa code is 123456. It expires in 10 minutes. Do not share it with anyone.')
})

test('checkCode outcomes', () => {
  const now = new Date('2026-12-15T10:00:00Z')
  const hash = hashCode('123456', PHONE, 'signup', SECRET)
  const row = (o = {}) => ({ codeHash: hash, attempts: 0, expiresAt: new Date(now.getTime() + 60_000), usedAt: null, ...o })
  assert.equal(checkCode(null, hash, now), 'missing')
  assert.equal(checkCode(row(), hash, now), 'ok')
  assert.equal(checkCode(row(), hashCode('000000', PHONE, 'signup', SECRET), now), 'wrong')
  assert.equal(checkCode(row({ attempts: 4 }), hashCode('000000', PHONE, 'signup', SECRET), now), 'wrong')
  assert.equal(checkCode(row({ attempts: 5 }), hash, now), 'locked')
  assert.equal(checkCode(row({ attempts: 9 }), hash, now), 'locked')
  assert.equal(checkCode(row({ usedAt: now }), hash, now), 'used')
  assert.equal(checkCode(row({ expiresAt: new Date(now.getTime() - 1) }), hash, now), 'expired')
  assert.equal(checkCode(row({ expiresAt: now }), hash, now), 'expired')
  // purpose binding: a reset hash does not match a signup row
  assert.equal(checkCode(row(), hashCode('123456', PHONE, 'reset', SECRET), now), 'wrong')
  // malformed stored hash must not throw
  assert.equal(checkCode(row({ codeHash: 'zz' }), hash, now), 'wrong')
})

test('hashCode refuses a missing or short secret', () => {
  assert.throws(() => hashCode('123456', '9800000000', 'signup', ''))
  assert.throws(() => hashCode('123456', '9800000000', 'signup', 'short'))
})

test('.invalid emails are reserved for placeholders', () => {
  assert.equal(isReservedEmail('p9812345678@phone.invalid'), true)
  assert.equal(isReservedEmail(' P9812345678@PHONE.INVALID '), true)
  assert.equal(isReservedEmail('x@anything.Invalid'), true)
  assert.equal(isReservedEmail('a@invalid.com'), false)
  assert.equal(isReservedEmail('a@b.invalidx'), false)
  assert.equal(isReservedEmail(undefined), false)
})
