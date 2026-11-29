import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTokenResponse, chooseToken, pickSource, renewalTargets } from './tokens.mjs'

const NOW = 1_800_000_000_000
const DAY = 24 * 60 * 60 * 1000

test('parseTokenResponse: a complete response becomes a token record', () => {
  assert.deepEqual(parseTokenResponse({ access_token: 'a', refresh_token: 'r', expires_in: 2592000, refresh_expires_in: 15552000 }, NOW),
    { accessToken: 'a', refreshToken: 'r', expiresAt: NOW + 2592000000, refreshExpiresAt: NOW + 15552000000 })
})

test('parseTokenResponse: an incomplete response is rejected, never saved', () => {
  assert.throws(() => parseTokenResponse({ refresh_token: 'r', expires_in: 10 }, NOW), /access_token/)
  assert.throws(() => parseTokenResponse({ access_token: 'a', expires_in: 10 }, NOW), /refresh_token/)
  assert.throws(() => parseTokenResponse({ access_token: 'a', refresh_token: 'r' }, NOW), /expires_in/)
})

test('chooseToken: fresh token is used as is', () => {
  assert.equal(chooseToken({ expiresAt: NOW + 20 * DAY, refreshExpiresAt: NOW + 100 * DAY }, NOW, true), 'use')
})

test('chooseToken: close to expiry renews only where renewal is allowed', () => {
  const t = { expiresAt: NOW + 3 * DAY, refreshExpiresAt: NOW + 100 * DAY }
  assert.equal(chooseToken(t, NOW, true), 'renew')
  assert.equal(chooseToken(t, NOW, false), 'use')
})

test('chooseToken: expired access token with renewal off, or expired refresh token, is a clear dead end', () => {
  assert.equal(chooseToken({ expiresAt: NOW - DAY, refreshExpiresAt: NOW + 100 * DAY }, NOW, false), 'expired')
  assert.equal(chooseToken({ expiresAt: NOW - DAY, refreshExpiresAt: NOW - DAY }, NOW, true), 'reauthorize')
})

// ── Where a shop's tokens come from ─────────────────────────────────────────
const TOKENS = { accessToken: 'a', refreshToken: 'r', expiresAt: NOW + 30 * DAY, refreshExpiresAt: 0 }

test('pickSource: a connection with tokens wins over everything else', () => {
  assert.equal(pickSource({ connection: { tokens: TOKENS }, legacyRow: { value: '{}' }, env: TOKENS }), 'connection')
})

test('pickSource: a connection without tokens falls through to the legacy settings row', () => {
  assert.equal(pickSource({ connection: { tokens: null }, legacyRow: { value: '{}' }, env: TOKENS }), 'legacy')
  assert.equal(pickSource({ connection: null, legacyRow: { value: '{}' }, env: null }), 'legacy')
})

test('pickSource: the environment is the last resort', () => {
  assert.equal(pickSource({ connection: null, legacyRow: null, env: TOKENS }), 'env')
})

test('pickSource: nothing anywhere is null', () => {
  assert.equal(pickSource({ connection: null, legacyRow: null, env: null }), null)
})

// ── Where a renewed token is written ────────────────────────────────────────
test('renewalTargets: a connection alone is written to the connection', () => {
  assert.deepEqual(renewalTargets('connection', false), ['connection'])
})

test('renewalTargets: while the old settings row still exists it is kept current too, so a rollback finds a live token', () => {
  assert.deepEqual(renewalTargets('connection', true), ['connection', 'legacy'])
})

test('renewalTargets: legacy and env tokens are written to the settings row only', () => {
  assert.deepEqual(renewalTargets('legacy', true), ['legacy'])
  assert.deepEqual(renewalTargets('env', false), ['legacy'])
})
