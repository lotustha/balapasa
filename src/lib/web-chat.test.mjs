import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VISITOR_COOKIE, visitorCookieName, newVisitorId, visitorCustomerId, guestPhone, WEB_LIMITS } from './web-chat.ts'
import { normaliseNepalMobile } from './delivery/phone.ts'

const phone = (raw) => guestPhone(raw, normaliseNepalMobile)

test('the cookie name and limits', () => {
  assert.equal(VISITOR_COOKIE, 'bp_chat')
  assert.deepEqual(WEB_LIMITS, { perMinute: 20, perIp10Min: 30, newThreadsPerIpHour: 5 })
})

test('a visitor id is 32 lowercase hex characters from 16 bytes', () => {
  const id = newVisitorId(new Uint8Array([0, 1, 2, 10, 15, 16, 127, 128, 170, 171, 200, 220, 239, 240, 254, 255]))
  assert.equal(id, '0001020a0f107f80aaabc8dceff0feff')
  assert.match(newVisitorId(crypto.getRandomValues(new Uint8Array(16))), /^[0-9a-f]{32}$/)
})

test('only a well-formed cookie maps to a website customer id', () => {
  const id = 'a'.repeat(16) + '0123456789abcdef'
  assert.equal(visitorCustomerId(id), 'web:' + id)
  assert.equal(visitorCustomerId('zz'), null)
  assert.equal(visitorCustomerId(undefined), null)
  assert.equal(visitorCustomerId(''), null)
  assert.equal(visitorCustomerId(id + 'a'), null)
  assert.equal(visitorCustomerId(id.slice(1)), null)
  assert.equal(visitorCustomerId(id.toUpperCase()), null)
  assert.equal(visitorCustomerId('g'.repeat(32)), null)
  assert.equal(visitorCustomerId('web:' + id), null)
})

test('a guest phone is a Nepali mobile number, digits only', () => {
  assert.equal(phone('98-0000 0001'), '9800000001')
  assert.equal(phone('+977 9800000001'), '9800000001')
  assert.equal(phone('9700000002'), '9700000002')
  assert.equal(phone('12345'), null)
  assert.equal(phone('0123456789'), null)
  assert.equal(phone(42), null)
  assert.equal(phone(9800000001), null)
  assert.equal(phone(undefined), null)
  assert.equal(phone(null), null)
})

test('the cookie is host-only (__Host-) in production, plain in development', () => {
  assert.equal(visitorCookieName(true), '__Host-bp_chat')
  assert.equal(visitorCookieName(false), 'bp_chat')
})
