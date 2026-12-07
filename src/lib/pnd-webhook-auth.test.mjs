import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { checkPndWebhook, webhookHeaderNames } from './pnd-webhook-auth.ts'

const SECRET = 'FAKE-T7-SECRET-abc123'
const RAW = '{"tracking_number":"PNDFAKE-1","status":"delivered","timestamp":"12-07-2026 10:00:00"}'
const hmac = (raw, key = SECRET) => crypto.createHmac('sha256', key).update(raw, 'utf8').digest('hex')
const headers = h => name => h[name] ?? null

test('an HMAC hex signature of the raw body verifies', () => {
  assert.deepEqual(checkPndWebhook(RAW, headers({ 'x-webhook-signature': hmac(RAW) }), SECRET),
    { present: true, verified: true, header: 'x-webhook-signature' })
})

test('an HMAC with the sha256= prefix verifies, in any of the three signature headers', () => {
  for (const name of ['x-webhook-signature', 'x-pickndrop-signature', 'x-signature']) {
    assert.deepEqual(checkPndWebhook(RAW, headers({ [name]: `sha256=${hmac(RAW)}` }), SECRET),
      { present: true, verified: true, header: name }, name)
  }
  // Upper-case hex is the same signature.
  assert.equal(checkPndWebhook(RAW, headers({ 'x-signature': hmac(RAW).toUpperCase() }), SECRET).verified, true)
})

test('the plain shared secret verifies in any of the four secret headers', () => {
  for (const name of ['x-webhook-secret', 'x-pickndrop-secret', 'webhook-secret', 'x-api-secret']) {
    assert.deepEqual(checkPndWebhook(RAW, headers({ [name]: SECRET }), SECRET),
      { present: true, verified: true, header: name }, name)
  }
})

test('a wrong value is present but not verified', () => {
  assert.deepEqual(checkPndWebhook(RAW, headers({ 'x-webhook-signature': hmac(RAW, 'FAKE-OTHER') }), SECRET),
    { present: true, verified: false, header: 'x-webhook-signature' })
  assert.deepEqual(checkPndWebhook(RAW, headers({ 'x-webhook-secret': 'FAKE-wrong' }), SECRET),
    { present: true, verified: false, header: 'x-webhook-secret' })
  // A signature of another body.
  assert.equal(checkPndWebhook(RAW, headers({ 'x-signature': hmac(RAW + ' ') }), SECRET).verified, false)
  // Garbage that is not hex.
  assert.equal(checkPndWebhook(RAW, headers({ 'x-signature': 'not-a-signature' }), SECRET).verified, false)
  // The secret itself in a signature header is not an HMAC.
  assert.equal(checkPndWebhook(RAW, headers({ 'x-signature': SECRET }), SECRET).verified, false)
})

test('a wrong signature beside a right plain secret still verifies, naming the header that did', () => {
  assert.deepEqual(checkPndWebhook(RAW, headers({ 'x-signature': 'bad', 'x-api-secret': SECRET }), SECRET),
    { present: true, verified: true, header: 'x-api-secret' })
})

test('no stored secret: nothing verifies; no header: not present', () => {
  assert.deepEqual(checkPndWebhook(RAW, headers({ 'x-webhook-secret': '' }), SECRET), { present: false, verified: false, header: null })
  assert.deepEqual(checkPndWebhook(RAW, headers({}), SECRET), { present: false, verified: false, header: null })
  assert.deepEqual(checkPndWebhook(RAW, headers({ 'x-webhook-secret': SECRET }), null), { present: true, verified: false, header: 'x-webhook-secret' })
  assert.deepEqual(checkPndWebhook(RAW, headers({ 'x-webhook-secret': ' ' }), '  '), { present: true, verified: false, header: 'x-webhook-secret' })
})

test('header names: standard HTTP and proxy headers are dropped, the rest kept sorted and lower case', () => {
  const names = [
    'Host', 'Content-Type', 'Content-Length', 'Accept', 'Accept-Encoding', 'User-Agent', 'Connection',
    'X-Forwarded-For', 'X-Forwarded-Proto', 'X-Real-IP', 'CF-Ray', 'CF-Connecting-IP', 'CDN-Loop', 'Via',
    'traceparent', 'X-Webhook-Signature', 'Authorization', 'X-PND-Token',
  ]
  assert.equal(webhookHeaderNames(names), 'authorization,x-pnd-token,x-webhook-signature')
})

test('header names: duplicates once, empty when nothing is left, never over 300 characters', () => {
  assert.equal(webhookHeaderNames(['X-A', 'x-a']), 'x-a')
  assert.equal(webhookHeaderNames(['host', 'content-type']), '')
  const many = Array.from({ length: 60 }, (_, i) => `x-custom-header-${String(i).padStart(2, '0')}`)
  const out = webhookHeaderNames(many)
  assert.ok(out.length <= 300, String(out.length))
  assert.ok(out.startsWith('x-custom-header-00,x-custom-header-01'))
  assert.ok(!out.endsWith(','))
  assert.ok(out.split(',').every(n => many.includes(n)))
})
