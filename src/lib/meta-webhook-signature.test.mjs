import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { metaSignatureValid } from './meta-webhook-signature.ts'

const SECRET = 'app-secret-123'
const RAW = '{"object":"whatsapp_business_account","entry":[{"id":"1"}]}'
const sign = (raw, secret = SECRET) => 'sha256=' + crypto.createHmac('sha256', secret).update(raw, 'utf8').digest('hex')

test('a post signed with the app secret is valid', () => {
  assert.equal(metaSignatureValid(RAW, sign(RAW), SECRET), true)
  // Upper-case hex and surrounding space are accepted.
  assert.equal(metaSignatureValid(RAW, ' ' + sign(RAW).toUpperCase().replace('SHA256=', 'sha256=') + ' ', SECRET), true)
})

test('a changed body or another secret is not valid', () => {
  assert.equal(metaSignatureValid(RAW + ' ', sign(RAW), SECRET), false)
  assert.equal(metaSignatureValid(RAW, sign(RAW, 'other'), SECRET), false)
})

test('no secret, no header, or a malformed header is not valid', () => {
  assert.equal(metaSignatureValid(RAW, sign(RAW), null), false)
  assert.equal(metaSignatureValid(RAW, sign(RAW), '  '), false)
  assert.equal(metaSignatureValid(RAW, null, SECRET), false)
  assert.equal(metaSignatureValid(RAW, '', SECRET), false)
  assert.equal(metaSignatureValid(RAW, 'sha256=xyz', SECRET), false)
  assert.equal(metaSignatureValid(RAW, 'sha256=' + 'g'.repeat(64), SECRET), false)
  assert.equal(metaSignatureValid(RAW, sign(RAW).slice(0, -2), SECRET), false)
})
