import test from 'node:test'
import assert from 'node:assert/strict'
import { applyMissing, APPLY_ORDER } from './apply-form.ts'

const full = { name: 'SEED Shop', pan: '123456789', contactName: 'Seed Person', phone: '9800000000', email: 'seed-a@example.invalid', password: 'longenough' }

test('a filled form has nothing missing, signed in or not', () => {
  assert.deepEqual(applyMissing(full, false), {})
  assert.deepEqual(applyMissing({ ...full, password: '' }, true), {})
})

test('an empty form names every field a visitor without an account must fill', () => {
  const empty = { name: '', pan: '', contactName: '', phone: '', email: '', password: '' }
  const missing = applyMissing(empty, false)
  assert.deepEqual(Object.keys(missing), ['name', 'pan', 'contactName', 'phone', 'email', 'password'])
  assert.equal(missing.name, 'Enter your business name')
  assert.equal(missing.pan, 'Enter your PAN number')
  assert.equal(missing.contactName, 'Enter your name')
  assert.equal(missing.phone, 'Enter your phone number')
  assert.equal(missing.email, 'Enter your email address')
  assert.equal(missing.password, 'Choose a password of at least 8 characters')
})

test('a signed-in visitor is never asked for a password or the email they are signed in with', () => {
  const missing = applyMissing({ name: '', pan: '', contactName: '', phone: '', email: '', password: '' }, true)
  assert.deepEqual(Object.keys(missing), ['name', 'pan', 'contactName', 'phone'])
})

test('spaces alone count as missing', () => {
  assert.deepEqual(Object.keys(applyMissing({ ...full, name: '   ', phone: '\t' }, false)), ['name', 'phone'])
})

test('a short password is named with the rule the Classic form uses', () => {
  assert.deepEqual(applyMissing({ ...full, password: 'short' }, false), { password: 'Choose a password of at least 8 characters' })
})

test('the order of the fields is the order on the page', () => {
  assert.deepEqual(APPLY_ORDER, ['name', 'pan', 'contactName', 'phone', 'email', 'password'])
})
