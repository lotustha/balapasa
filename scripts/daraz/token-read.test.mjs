import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { seal } from './secretbox.mjs'
import { readableToken, readAccessToken, EXPIRY_MARGIN_MS } from './token-read.mjs'

const NOW = 1_800_000_000_000
const DAY = 24 * 60 * 60 * 1000
const tokensAt = expiresAt => ({ accessToken: 'a', refreshToken: 'r', expiresAt, refreshExpiresAt: NOW + 100 * DAY })
const NOT_CONNECTED = { ok: false, code: 'NOT_CONNECTED' }

test('no connection, no tokens, or a disconnected shop reads as not connected', () => {
  assert.deepEqual(readableToken(null, NOW), NOT_CONNECTED)
  assert.deepEqual(readableToken({ status: 'CONNECTED', tokens: null }, NOW), NOT_CONNECTED)
  assert.deepEqual(readableToken({ status: 'DISCONNECTED', tokens: tokensAt(NOW + 20 * DAY) }, NOW), NOT_CONNECTED)
})

test('a shop that must re-authorize says so', () => {
  assert.deepEqual(readableToken({ status: 'REAUTH_NEEDED', tokens: tokensAt(NOW + 20 * DAY) }, NOW), { ok: false, code: 'REAUTH_NEEDED' })
})

test('an expired token, or one inside the last minute, is expired', () => {
  assert.equal(EXPIRY_MARGIN_MS, 60_000)
  const expired = { ok: false, code: 'EXPIRED' }
  assert.deepEqual(readableToken({ status: 'CONNECTED', tokens: tokensAt(NOW - 1) }, NOW), expired)
  assert.deepEqual(readableToken({ status: 'CONNECTED', tokens: tokensAt(NOW + 30_000) }, NOW), expired)
  assert.deepEqual(readableToken({ status: 'CONNECTED', tokens: tokensAt(NOW + EXPIRY_MARGIN_MS) }, NOW), expired)
})

test('a token three days from expiry is used as it is', () => {
  assert.deepEqual(readableToken({ status: 'CONNECTED', tokens: tokensAt(NOW + 3 * DAY) }, NOW), { ok: true, accessToken: 'a' })
  assert.deepEqual(readableToken({ status: 'CONNECTED', tokens: tokensAt(NOW + EXPIRY_MARGIN_MS + 1) }, NOW), { ok: true, accessToken: 'a' })
})

// Runs fn with a fresh token key, both renew switches on, and a fetch that counts and refuses every use.
async function whereRenewalIsOn(fn) {
  const names = ['DARAZ_TOKEN_KEY', 'DARAZ_TOKEN_RENEW', 'DARAZ_TOKEN_FORCE_RENEW']
  const saved = { fetch: globalThis.fetch, env: names.map(n => process.env[n]) }
  process.env.DARAZ_TOKEN_KEY = randomBytes(32).toString('base64')
  process.env.DARAZ_TOKEN_RENEW = '1'
  process.env.DARAZ_TOKEN_FORCE_RENEW = '1'
  const net = { used: 0 }
  globalThis.fetch = async () => { net.used++; throw new Error('network used') }
  try {
    return await fn(net)
  } finally {
    globalThis.fetch = saved.fetch
    names.forEach((n, i) => { if (saved.env[i] === undefined) delete process.env[n]; else process.env[n] = saved.env[i] })
  }
}

// A db whose every query is recorded and answered with one shop's connection row.
function fakeDb(tokens, { status = 'CONNECTED', key } = {}) {
  const calls = []
  const row = {
    id: 'conn1', shop_id: 'shop1', seller_id: 's1', status, tokens_enc: seal(JSON.stringify(tokens), key ?? process.env.DARAZ_TOKEN_KEY),
    orders_cursor: null, orders_from: null, slug: 'test-shop', name: 'Test Shop', shop_status: 'ACTIVE', vendor_status: 'ACTIVE', is_platform: false,
  }
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return { rows: [row] } } }
}

test('readAccessToken reads once, writes nothing and calls nothing, even where renewal is switched on', async () => {
  await whereRenewalIsOn(async net => {
    const db = fakeDb(tokensAt(NOW + 3 * DAY))
    assert.equal(await readAccessToken(db, 'shop1', NOW), 'a')
    assert.equal(db.calls.length, 1)
    assert.match(db.calls[0].sql, /^\s*SELECT/i)
    assert.deepEqual(db.calls[0].params, ['shop1'])
    assert.equal(net.used, 0)
  })
})

test('readAccessToken on an expired token fails with its code and still writes nothing', async () => {
  await whereRenewalIsOn(async net => {
    const db = fakeDb(tokensAt(NOW - DAY))
    await assert.rejects(readAccessToken(db, 'shop1', NOW), err => err instanceof Error && err.code === 'EXPIRED')
    assert.equal(db.calls.length, 1)
    assert.match(db.calls[0].sql, /^\s*SELECT/i)
    assert.equal(net.used, 0)
  })
})

test('readAccessToken gives the other two codes the same way, and never puts a token in the message', async () => {
  await whereRenewalIsOn(async net => {
    const reauth = fakeDb({ ...tokensAt(NOW + 20 * DAY), accessToken: 'secret-access' }, { status: 'REAUTH_NEEDED' })
    await assert.rejects(readAccessToken(reauth, 'shop1', NOW), err => err.code === 'REAUTH_NEEDED' && !/secret-access/.test(err.message))
    const none = { calls: [], query: async sql => { none.calls.push(sql); return { rows: [] } } }
    await assert.rejects(readAccessToken(none, 'shop1', NOW), err => err.code === 'NOT_CONNECTED')
    assert.equal(reauth.calls.length, 1)
    assert.equal(none.calls.length, 1)
    assert.equal(net.used, 0)
  })
})

test('a wrong key is loud, not "not connected"', async () => {
  await whereRenewalIsOn(async () => {
    const db = fakeDb(tokensAt(NOW + 20 * DAY), { key: randomBytes(32).toString('base64') })
    await assert.rejects(readAccessToken(db, 'shop1', NOW), err => /could not be decrypted/.test(err.message) && err.code === undefined)
  })
})
