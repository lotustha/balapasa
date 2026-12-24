import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSignIn, signInDecision, signInMessage, signInUrl } from './wa-signin-rules.ts'

test('parseSignIn: only the whole message', () => {
  assert.equal(parseSignIn(' sign in bp-abc234 '), 'BP-ABC234')
  assert.equal(parseSignIn('Signin BP-ABC234'), 'BP-ABC234')
  for (const t of ['Verify BP-ABC234', 'please Sign in BP-ABC234', 'Sign in BP-ABC23', 'Sign in BP-ABC230', '', null]) assert.equal(parseSignIn(t), null, String(t))
  const url = new URL(signInUrl('9779765346535', 'BP-ABC234'))
  assert.equal(parseSignIn(url.searchParams.get('text')), 'BP-ABC234')
})

test('signInMessage: the token is only after the #', () => {
  const t = signInMessage('012345', 'TOKEN', 'https://x')
  assert.ok(t.includes('https://x/login/whatsapp#TOKEN') && t.includes('012345'))
})

test('signInDecision: only the one confirmed customer account opens', () => {
  const row = (id, over = {}) => ({ id, role: 'CUSTOMER', phoneVerifiedAt: new Date(), ...over })
  const none = new Set()
  assert.deepEqual(signInDecision([], none), { do: 'create' })
  assert.equal(signInDecision([row('a')], none).account.id, 'a')
  assert.equal(signInDecision([row('b', { phoneVerifiedAt: null }), row('a')], none).account.id, 'a')
  assert.equal(signInDecision([row('a', { phoneVerifiedAt: null })], none).why, 'unconfirmed')
  assert.equal(signInDecision([row('a'), row('b')], none).why, 'unclear')
  for (const role of ['STAFF', 'MANAGER', 'ADMIN']) assert.equal(signInDecision([row('a', { role })], none).why, 'staff')
  assert.equal(signInDecision([row('a')], new Set(['a'])).why, 'staff')
})
