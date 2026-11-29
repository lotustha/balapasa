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
