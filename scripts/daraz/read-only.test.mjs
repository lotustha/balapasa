// Printing reads from Daraz and nothing more. These tests read the source of the print modules,
// so a later edit that reaches for a renewal or a write fails here before it reaches a shop.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = name => readFileSync(new URL(name, import.meta.url), 'utf8')

const FORBIDDEN = [
  'darazPost', 'tokens.mjs', '/auth/', 'saveTokens', 'markReauthNeeded', 'saveOrdersCursor',
  'DARAZ_TOKEN_RENEW', 'DARAZ_TOKEN_FORCE_RENEW', 'INSERT', 'UPDATE', 'DELETE',
]

test('the print modules cannot renew a token or change an order', () => {
  for (const file of ['./token-read.mjs', './documents.mjs']) {
    const text = source(file)
    for (const word of FORBIDDEN) assert.ok(!text.includes(word), `${file} contains ${word}`)
  }
})

test('the only Daraz path in documents.mjs is the document read', () => {
  const paths = source('./documents.mjs').match(/['"`]\/[a-z_]+(?:\/[a-z_]+)+['"`]/g) ?? []
  assert.ok(paths.length > 0, 'no Daraz path found in documents.mjs')
  for (const path of paths) assert.equal(path, "'/order/document/get'")
})

test('the orders job does not write the printed marks', () => {
  assert.ok(!source('./orders-sync.mjs').includes('printed_at'))
})

const WEB_FORBIDDEN = ['tokens.mjs', 'darazPost', 'getAccessToken', 'push-price', 'tokensEnc', 'DARAZ_TOKEN_RENEW', 'document.write']
const PRINT_SERVICE = '../../src/lib/vendor/print.ts'
const WEB_PRINT_FILES = [
  PRINT_SERVICE,
  '../../src/app/api/vendor/orders/print/route.ts',
  '../../src/app/api/vendor/orders/print-marks/route.ts',
  '../../src/app/api/vendor/orders/ticked/route.ts',
]

test('the web print code reaches Daraz only through the two read-only modules', () => {
  for (const file of WEB_PRINT_FILES) {
    const text = source(file)
    for (const word of WEB_FORBIDDEN) assert.ok(!text.includes(word), `${file} contains ${word}`)
  }
  const service = source(PRINT_SERVICE)
  assert.ok(service.includes('token-read.mjs'), 'print.ts does not use the read-only token reader')
  assert.ok(service.includes('documents.mjs'), 'print.ts does not use the document fetcher')
  // Everything print.ts takes from scripts/daraz, by import: those two files and no other.
  const imported = [...service.matchAll(/from\s+['"]([^'"]*scripts\/daraz\/[^'"]+)['"]/g)].map(m => m[1].split('/').pop()).sort()
  assert.deepEqual(imported, ['documents.mjs', 'token-read.mjs'])
  // One clock for the whole request: the signal is made once, not once per shop.
  assert.equal(service.split('AbortSignal.timeout(').length - 1, 1)
})

test('the still-to-go words are written in one place', () => {
  const text = source('../../src/lib/vendor/queries.ts')
  assert.ok(text.includes('DONE_WORDS'), 'queries.ts does not use DONE_WORDS')
  for (const word of ["'shipped'", "'deliver'"]) assert.ok(!text.includes(word), `queries.ts spells out ${word}`)
})

test('the blacklist helper of the Daraz jobs writes to the website only', () => {
  const text = source('./blocks.mjs')
  for (const word of ['darazPost', 'tokens.mjs', 'api.mjs', '/auth/', 'DARAZ_TOKEN_RENEW', 'DARAZ_TOKEN_FORCE_RENEW', 'push-price', 'mirror-', 'fetch(', 'import ']) {
    assert.ok(!text.includes(word), `blocks.mjs contains ${word}`)
  }
})
