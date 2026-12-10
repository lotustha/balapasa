import test from 'node:test'
import assert from 'node:assert/strict'
import { signState, verifyState, nonceMatches, createNonceLedger, newNonce, DARAZ_STATE_TTL_MS, DARAZ_STATE_SECRET_LABEL } from './daraz-state.ts'
import { derivedSecret } from '../delivery/quote-secret.ts'

const SECRET = derivedSecret(DARAZ_STATE_SECRET_LABEL, { JWT_SECRET: 'test-secret' })
const NOW = new Date(Date.UTC(2026, 11, 10, 6, 0))
const state = { vendorId: 'v1', shopId: 's1', profileId: 'p1', nonce: 'n-123' }

test('the state secret is its own: not the quote or prefill secret', () => {
  assert.notEqual(SECRET, derivedSecret('delivery-quote', { JWT_SECRET: 'test-secret' }))
  assert.notEqual(SECRET, derivedSecret('delivery-prefill', { JWT_SECRET: 'test-secret' }))
})

test('a fresh state reads back', () => {
  assert.deepEqual(verifyState(signState(state, SECRET, NOW), SECRET, NOW), state)
})

test('a state with no shop (connect makes the shop) reads back with shopId null', () => {
  const s = { ...state, shopId: null }
  assert.deepEqual(verifyState(signState(s, SECRET, NOW), SECRET, NOW), s)
})

test('an altered state is null', () => {
  const token = signState(state, SECRET, NOW)
  const [body, sig] = token.split('.')
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), s: 'someone-elses-shop' })).toString('base64url')
  assert.equal(verifyState(`${forged}.${sig}`, SECRET, NOW), null)
  assert.equal(verifyState(`${body}.${sig.slice(0, -2)}xx`, SECRET, NOW), null)
  assert.equal(verifyState(token, derivedSecret(DARAZ_STATE_SECRET_LABEL, { JWT_SECRET: 'other' }), NOW), null)
})

test('a state older than 10 minutes is null; one at 10 minutes still reads', () => {
  const token = signState(state, SECRET, NOW)
  assert.ok(verifyState(token, SECRET, new Date(NOW.getTime() + DARAZ_STATE_TTL_MS)))
  assert.equal(verifyState(token, SECRET, new Date(NOW.getTime() + DARAZ_STATE_TTL_MS + 1)), null)
})

test('malformed states are null', () => {
  for (const bad of [undefined, null, '', 'abc', 'a.b.c', '.x', 'x.', 42, 'x'.repeat(3000)]) assert.equal(verifyState(bad, SECRET, NOW), null)
})

test('signState refuses a state without vendor, profile or nonce', () => {
  assert.throws(() => signState({ ...state, nonce: '' }, SECRET, NOW))
  assert.throws(() => signState({ ...state, profileId: '' }, SECRET, NOW))
  assert.throws(() => signState(state, '', NOW))
})

test('the cookie nonce must equal the state nonce', () => {
  assert.equal(nonceMatches('n-123', state), true)
  assert.equal(nonceMatches('n-124', state), false)
  assert.equal(nonceMatches('', state), false)
  assert.equal(nonceMatches(undefined, state), false)
})

test('a nonce is used once; it is forgotten only after the state could have expired', () => {
  const ledger = createNonceLedger()
  assert.equal(ledger.consume('a', NOW), true)
  assert.equal(ledger.consume('a', NOW), false)
  assert.equal(ledger.consume('a', new Date(NOW.getTime() + DARAZ_STATE_TTL_MS)), false)
  assert.equal(ledger.consume('b', NOW), true)
  assert.equal(ledger.consume('a', new Date(NOW.getTime() + DARAZ_STATE_TTL_MS + 1)), true)
})

test('nonces are random and URL-safe', () => {
  const a = newNonce(), b = newNonce()
  assert.notEqual(a, b)
  assert.match(a, /^[A-Za-z0-9_-]{20,}$/)
})
