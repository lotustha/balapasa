import test from 'node:test'
import assert from 'node:assert/strict'
import { sentHereNote, authError } from './auth-form.ts'

test('the note says what the visitor was doing, for signing in and for a new account', () => {
  assert.equal(sentHereNote('follow', 'in'), 'Sign in to follow shops')
  assert.equal(sentHereNote('save', 'in'), 'Sign in to save products')
  assert.equal(sentHereNote('follow', 'up'), 'Create an account to follow shops')
  assert.equal(sentHereNote('save', 'up'), 'Create an account to save products')
})

test('a wrong email or password is put on the password field, in words that name both', () => {
  const e = authError('Invalid credentials', [['password', 'password']])
  assert.equal(e.field, 'password')
  assert.match(e.text, /email/i)
  assert.match(e.text, /password/i)
})

test('an answer that names a field is put on that field, the first rule that matches winning', () => {
  const rules = [['email', 'email'], ['password', 'password']]
  assert.deepEqual(authError('Email already registered', rules), { field: 'email', text: 'Email already registered' })
  assert.deepEqual(authError('Password must be at least 8 characters', rules), { field: 'password', text: 'Password must be at least 8 characters' })
  assert.deepEqual(authError('The two passwords do not match', [['again', 'match'], ['password', 'password']]),
    { field: 'again', text: 'The two passwords do not match' })
})

test('an answer that names no field stays with the form', () => {
  assert.deepEqual(authError('Too many attempts. Try again in 5 minutes.', [['email', 'email'], ['password', 'password']]),
    { field: null, text: 'Too many attempts. Try again in 5 minutes.' })
  assert.equal(authError('', [['email', 'email']]), null)
})
