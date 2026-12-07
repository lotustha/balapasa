import { test } from 'node:test'
import assert from 'node:assert/strict'
import { signQuote, verifyQuote, hashItems, QUOTE_TTL_MS } from './quote-token.ts'

const SECRET = 'FAKE-test-secret-not-real'
const NOW = 1_800_000_000_000

const payload = (over = {}) => ({
  provider: 'PICKNDROP',
  optionId: 'pnd-FAKE-1',
  name: 'Pick & Drop',
  charge: 125,
  finalCharge: 88,
  dest: { text: 'FAKE tole, Kathmandu', district: 'Kathmandu', municipality: 'Kathmandu', inValley: true, pnd: { branch: 'FAKE branch' } },
  itemsHash: hashItems([{ productId: 'prod-FAKE-1', quantity: 2 }]),
  exp: NOW + 60_000,
  ...over,
})

test('round trip: the payload comes back unchanged', () => {
  const p = payload()
  const token = signQuote(p, SECRET, NOW)
  assert.match(token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  assert.deepEqual(verifyQuote(token, SECRET, NOW), { ok: true, payload: p })
})

test('without an exp the token lasts 30 minutes from now', () => {
  const { exp: _omit, ...rest } = payload()
  const token = signQuote(rest, SECRET, NOW)
  const v = verifyQuote(token, SECRET, NOW)
  assert.equal(v.ok, true)
  assert.equal(v.payload.exp, NOW + 30 * 60 * 1000)
  assert.equal(QUOTE_TTL_MS, 30 * 60 * 1000)
  assert.deepEqual(verifyQuote(token, SECRET, NOW + QUOTE_TTL_MS + 1), { ok: false, reason: 'expired' })
})

test('any changed character is bad', () => {
  const token = signQuote(payload(), SECRET, NOW)
  for (let i = 0; i < token.length; i++) {
    const swap = token[i] === 'A' ? 'B' : 'A'
    const tampered = token.slice(0, i) + swap + token.slice(i + 1)
    assert.deepEqual(verifyQuote(tampered, SECRET, NOW), { ok: false, reason: 'bad' }, `position ${i}`)
  }
})

test('a different secret, a cut token or junk is bad', () => {
  const token = signQuote(payload(), SECRET, NOW)
  assert.deepEqual(verifyQuote(token, 'FAKE-other-secret', NOW), { ok: false, reason: 'bad' })
  assert.deepEqual(verifyQuote(token.slice(0, -1), SECRET, NOW), { ok: false, reason: 'bad' })
  assert.deepEqual(verifyQuote(token + '.x', SECRET, NOW), { ok: false, reason: 'bad' })
  assert.deepEqual(verifyQuote('', SECRET, NOW), { ok: false, reason: 'bad' })
  assert.deepEqual(verifyQuote('not-a-token', SECRET, NOW), { ok: false, reason: 'bad' })
  assert.deepEqual(verifyQuote(null, SECRET, NOW), { ok: false, reason: 'bad' })
})

test('a token whose payload was swapped for another signed payload is bad', () => {
  const a = signQuote(payload({ finalCharge: 88 }), SECRET, NOW)
  const b = signQuote(payload({ finalCharge: 0 }), SECRET, NOW)
  const mixed = b.split('.')[0] + '.' + a.split('.')[1]
  assert.deepEqual(verifyQuote(mixed, SECRET, NOW), { ok: false, reason: 'bad' })
})

test('now past exp is expired; at exp it still holds', () => {
  const token = signQuote(payload({ exp: NOW + 1000 }), SECRET, NOW)
  assert.equal(verifyQuote(token, SECRET, NOW + 1000).ok, true)
  assert.deepEqual(verifyQuote(token, SECRET, NOW + 1001), { ok: false, reason: 'expired' })
})

test('a tampered expired token is bad, not expired', () => {
  const token = signQuote(payload({ exp: NOW }), SECRET, NOW)
  const tampered = token.slice(0, -1) + (token.at(-1) === 'A' ? 'B' : 'A')
  assert.deepEqual(verifyQuote(tampered, SECRET, NOW + 5000), { ok: false, reason: 'bad' })
})

test('signing needs a secret', () => {
  assert.throws(() => signQuote(payload(), '', NOW))
  assert.deepEqual(verifyQuote(signQuote(payload(), SECRET, NOW), '', NOW), { ok: false, reason: 'bad' })
})

test('hashItems: same for reordered items, different when a quantity or variant changes', () => {
  const items = [
    { productId: 'prod-FAKE-1', variantId: 'var-FAKE-a', quantity: 1 },
    { productId: 'prod-FAKE-2', quantity: 3 },
    { productId: 'prod-FAKE-3', variantId: null, quantity: 2 },
  ]
  const h = hashItems(items)
  assert.match(h, /^[A-Za-z0-9_-]+$/)
  assert.equal(hashItems([items[2], items[0], items[1]]), h)
  assert.equal(hashItems([...items].reverse()), h)
  assert.notEqual(hashItems([items[0], items[1], { ...items[2], quantity: 3 }]), h)
  assert.notEqual(hashItems([{ ...items[0], variantId: 'var-FAKE-b' }, items[1], items[2]]), h)
  assert.notEqual(hashItems(items.slice(0, 2)), h)
  // A missing variant and a null variant are the same line.
  assert.equal(hashItems([{ productId: 'p', quantity: 1 }]), hashItems([{ productId: 'p', variantId: null, quantity: 1 }]))
})
