import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { seal, open } from './secretbox.mjs'

const KEY = randomBytes(32).toString('base64')
const OTHER = randomBytes(32).toString('base64')
const TEXT = JSON.stringify({ accessToken: 'a', refreshToken: 'r' })

test('seal then open returns the text that went in', () => {
  assert.equal(open(seal(TEXT, KEY), KEY), TEXT)
})

test('sealing the same text twice gives different output', () => {
  assert.notEqual(seal(TEXT, KEY), seal(TEXT, KEY))
})

test('the sealed form does not contain the text', () => {
  assert.equal(seal('refresh-token-value', KEY).includes('refresh-token-value'), false)
})

test('opening with another key fails', () => {
  assert.throws(() => open(seal(TEXT, KEY), OTHER), /could not be decrypted/)
})

test('an altered sealed value fails', () => {
  const sealed = seal(TEXT, KEY)
  const i = sealed.length - 3
  const altered = sealed.slice(0, i) + (sealed[i] === 'A' ? 'B' : 'A') + sealed.slice(i + 1)
  assert.throws(() => open(altered, KEY), /could not be decrypted/)
})

test('a value that was never sealed fails', () => {
  assert.throws(() => open('{"accessToken":"a"}', KEY), /could not be decrypted/)
})

test('a key that is not 32 bytes is refused, for sealing and opening', () => {
  const short = randomBytes(16).toString('base64')
  assert.throws(() => seal(TEXT, short), /DARAZ_TOKEN_KEY is missing or not 32 bytes/)
  assert.throws(() => open('v1.a.b.c', short), /DARAZ_TOKEN_KEY is missing or not 32 bytes/)
})

test('a missing key is refused', () => {
  assert.throws(() => seal(TEXT, ''), /DARAZ_TOKEN_KEY is missing or not 32 bytes/)
  assert.throws(() => seal(TEXT, undefined), /DARAZ_TOKEN_KEY is missing or not 32 bytes/)
})
