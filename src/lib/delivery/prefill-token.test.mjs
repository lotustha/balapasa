import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { signPrefill, verifyPrefill, PREFILL_TTL_MS } from './prefill-token.ts'
import { derivedSecret, prefillSecret, quoteSecret, PREFILL_SECRET_LABEL } from './quote-secret.ts'

const SECRET = 'FAKE-prefill-secret-not-real'
const NOW = new Date('2026-12-07T06:00:00Z')
const later = ms => new Date(NOW.getTime() + ms)

test('round trip: phone, name, address and pin come back', () => {
  const v = { phone: '9800000001', name: 'FAKE Buyer', address: 'FAKE tole, Kathmandu', lat: 27.7, lng: 85.3 }
  const token = signPrefill(v, SECRET, NOW)
  assert.match(token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  assert.deepEqual(verifyPrefill(token, SECRET, NOW), v)
})

test('only the phone is required; absent fields stay absent', () => {
  const token = signPrefill({ phone: '9700000002' }, SECRET, NOW)
  assert.deepEqual(verifyPrefill(token, SECRET, NOW), { phone: '9700000002' })
})

test('valid for 7 days, then null', () => {
  assert.equal(PREFILL_TTL_MS, 7 * 24 * 60 * 60 * 1000)
  const token = signPrefill({ phone: '9800000001' }, SECRET, NOW)
  assert.deepEqual(verifyPrefill(token, SECRET, later(PREFILL_TTL_MS)), { phone: '9800000001' })
  assert.equal(verifyPrefill(token, SECRET, later(PREFILL_TTL_MS + 1)), null)
})

test('a changed character, another key or junk gives null', () => {
  const token = signPrefill({ phone: '9800000001', name: 'FAKE' }, SECRET, NOW)
  const flipped = token.slice(0, 5) + (token[5] === 'A' ? 'B' : 'A') + token.slice(6)
  assert.equal(verifyPrefill(flipped, SECRET, NOW), null)
  const sigFlip = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A')
  assert.equal(verifyPrefill(sigFlip, SECRET, NOW), null)
  assert.equal(verifyPrefill(token, 'FAKE-other-secret', NOW), null)
  for (const junk of ['', 'abc', 'a.b.c', '.', null, undefined, 42]) assert.equal(verifyPrefill(junk, SECRET, NOW), null)
})

test('a signed payload whose phone is not a string, or whose pin is not numeric, gives null or drops the pin', () => {
  // Signed by us but malformed: phone missing.
  const body = Buffer.from(JSON.stringify({ name: 'FAKE', exp: NOW.getTime() + 1000 })).toString('base64url')
  const sig = createHmac('sha256', SECRET).update(body, 'utf8').digest('base64url')
  assert.equal(verifyPrefill(`${body}.${sig}`, SECRET, NOW), null)
  const body2 = Buffer.from(JSON.stringify({ phone: '9800000001', lat: '27.7', lng: 85.3, exp: NOW.getTime() + 1000 })).toString('base64url')
  const sig2 = createHmac('sha256', SECRET).update(body2, 'utf8').digest('base64url')
  assert.deepEqual(verifyPrefill(`${body2}.${sig2}`, SECRET, NOW), { phone: '9800000001' })
})

test('signPrefill refuses an empty secret', () => {
  assert.throws(() => signPrefill({ phone: '9800000001' }, '', NOW))
})

test('prefillSecret is HMAC-SHA256(JWT_SECRET, "delivery-prefill"), distinct from the quote secret', () => {
  assert.equal(PREFILL_SECRET_LABEL, 'delivery-prefill')
  const want = createHmac('sha256', 'abc').update('delivery-prefill', 'utf8').digest('hex')
  assert.equal(prefillSecret({ JWT_SECRET: 'abc' }), want)
  assert.equal(derivedSecret('delivery-prefill', { JWT_SECRET: 'abc' }), want)
  assert.notEqual(prefillSecret({ JWT_SECRET: 'abc' }), quoteSecret({ JWT_SECRET: 'abc' }))
  assert.throws(() => prefillSecret({ NODE_ENV: 'production' }), /JWT_SECRET is not set/)
})
