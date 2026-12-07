import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normaliseEmail } from './normalise-email.ts'

test('trims and lower-cases a valid address', () => {
  assert.equal(normaliseEmail('  FAKE.Buyer@Example.COM '), 'fake.buyer@example.com')
  assert.equal(normaliseEmail('a@b.co'), 'a@b.co')
})

test('needs exactly one @, a local part, and a dot inside the domain', () => {
  for (const bad of ['', '   ', 'fake', 'fake@', '@example.com', 'fake@example', 'a@@b.com', 'a@b@c.com',
    'fake@.com', 'fake@example.', 'fa ke@example.com']) {
    assert.equal(normaliseEmail(bad), null, bad)
  }
})

test('at most 254 characters', () => {
  const domain = '@example.com'
  const ok = 'a'.repeat(254 - domain.length) + domain
  assert.equal(normaliseEmail(ok), ok)
  assert.equal(normaliseEmail('a' + ok), null)
})

test('non-strings give null', () => {
  for (const v of [null, undefined, 42, {}, ['a@b.co']]) assert.equal(normaliseEmail(v), null)
})
