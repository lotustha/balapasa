import test from 'node:test'
import assert from 'node:assert/strict'
import { shopSlug, shopNameProblem, RESERVED_SLUGS } from './slug.ts'

const free = () => false

test('a name becomes lower-case words joined by hyphens', () => {
  assert.equal(shopSlug("Ram's Gadgets!", free), 'rams-gadgets')
  assert.equal(shopSlug('  Hello   World  ', free), 'hello-world')
})

test('a taken slug gets the next free number', () => {
  const taken = new Set(['rams-gadgets', 'rams-gadgets-2'])
  assert.equal(shopSlug("Ram's Gadgets", s => taken.has(s)), 'rams-gadgets-3')
})

test('a reserved word is never used as it is', () => {
  assert.equal(shopSlug('Admin', free), 'admin-2')
  assert.equal(shopSlug('TrendWave', free), 'trendwave-2')
  assert.equal(RESERVED_SLUGS.has('balapasa'), true)
})

test('a very short name is padded to a usable slug', () => {
  const slug = shopSlug('ab', free)
  assert.match(slug, /^[a-z0-9-]{3,40}$/)
  assert.equal(slug.startsWith('ab'), true)
})

test('a name with no usable letters still gives a slug', () => {
  assert.match(shopSlug('पसल', free), /^[a-z0-9-]{3,40}$/)
})

test('a long name is cut to 40 characters, and stays within 40 with a number', () => {
  const long = 'a'.repeat(60)
  assert.equal(shopSlug(long, free).length, 40)
  const second = shopSlug(long, s => s === 'a'.repeat(40))
  assert.equal(second.length <= 40, true)
  assert.equal(second.endsWith('-2'), true)
})

test('a slug never starts or ends with a hyphen', () => {
  assert.equal(shopSlug('--Store--', free), 'store')
})

test('a shop name cannot hold an angle bracket', () => {
  assert.equal(shopNameProblem("Ram's Gadgets & More"), null)
  assert.equal(shopNameProblem('</script><script src=//evil.example/x.js></script>'), 'A shop name cannot contain < or >')
  assert.equal(shopNameProblem('a > b'), 'A shop name cannot contain < or >')
  assert.equal(shopNameProblem('x'), 'Give the shop a name')
  assert.equal(shopNameProblem(''), 'Give the shop a name')
})
