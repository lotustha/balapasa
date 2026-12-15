import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normaliseNepalMobile, samePhone } from './phone.ts'

test('a Nepal mobile written with +977, a leading 0, spaces or dashes becomes its 10 digits', () => {
  assert.equal(normaliseNepalMobile('+977 9812345678'), '9812345678')
  assert.equal(normaliseNepalMobile('09812345678'), '9812345678')
  assert.equal(normaliseNepalMobile('98-1234-5678'), '9812345678')
  assert.equal(normaliseNepalMobile('977-9712345678'), '9712345678')
  assert.equal(normaliseNepalMobile(' 9812345678 '), '9812345678')
})

test('anything that is not 10 digits starting 98 or 97 is refused', () => {
  assert.equal(normaliseNepalMobile('9612345678'), null)
  assert.equal(normaliseNepalMobile('12345'), null)
  assert.equal(normaliseNepalMobile(''), null)
  assert.equal(normaliseNepalMobile('014123456'), null)        // a landline
  assert.equal(normaliseNepalMobile('98123456789'), null)      // 11 digits, no leading 0
})

test('a number that itself starts 977 is kept, not stripped as a country code', () => {
  assert.equal(normaliseNepalMobile('9771234567'), '9771234567')
  assert.equal(normaliseNepalMobile('+977 9771234567'), '9771234567')
})

test('samePhone compares Nepal mobiles normalised, others trimmed', () => {
  assert.equal(samePhone('9800000001', '+977 980-000-0001'), true)
  assert.equal(samePhone('09800000001', '9800000001'), true)
  assert.equal(samePhone('9800000001', '9800000002'), false)
  assert.equal(samePhone(null, ''), true)
  assert.equal(samePhone(null, '9800000001'), false)
  assert.equal(samePhone(' 01-4412345 ', '01-4412345'), true)
})
