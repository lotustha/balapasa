import test from 'node:test'
import assert from 'node:assert/strict'
import { authorizeUrl, connectMessage, connectRefusal, sellerFromToken, CONNECT_MESSAGES, CONNECT_STATE_MS } from './connect-rules.mjs'

test('the authorize address asks Daraz for a code, always shows the login, and carries the state', () => {
  const url = new URL(authorizeUrl({ appKey: '123456', redirectUri: 'https://balapasa.com.np/api/daraz/callback', state: 'abc' }))
  assert.equal(url.origin + url.pathname, 'https://api.daraz.com.np/oauth/authorize')
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('force_auth'), 'true')
  assert.equal(url.searchParams.get('client_id'), '123456')
  assert.equal(url.searchParams.get('redirect_uri'), 'https://balapasa.com.np/api/daraz/callback')
  assert.equal(url.searchParams.get('state'), 'abc')
})

test('a state lasts ten minutes', () => {
  assert.equal(CONNECT_STATE_MS, 10 * 60 * 1000)
})

test('the seller comes from the token answer: its Nepal entry first, then any', () => {
  assert.deepEqual(sellerFromToken({ account: 'a@b.np', country_user_info: [{ country: 'pk', seller_id: '9' }, { country: 'np', seller_id: 1001 }] }),
    { sellerId: '1001', account: 'a@b.np' })
  assert.deepEqual(sellerFromToken({ account: 'x', country_user_info: [{ seller_id: '77' }] }), { sellerId: '77', account: 'x' })
  assert.deepEqual(sellerFromToken({ country_user_info: [] }), { sellerId: null, account: '' })
  assert.deepEqual(sellerFromToken(null), { sellerId: null, account: '' })
})

test('no seller id is refused', () => {
  assert.equal(connectRefusal({ mode: 'NEW', sellerId: null }), 'no-seller')
})

test('a banned Daraz seller is refused', () => {
  assert.equal(connectRefusal({ mode: 'NEW', sellerId: '1', banned: true }), 'banned')
})

test('a seller live on another shop is refused', () => {
  assert.equal(connectRefusal({ mode: 'NEW', sellerId: '1', liveElsewhere: true }), 'taken')
  // Reconnecting the same shop is not "another shop".
  assert.equal(connectRefusal({ mode: 'RECONNECT', sellerId: '1', shopSellerId: '1', liveElsewhere: false }), null)
})

test('reconnecting needs the same Daraz account the shop was first connected to', () => {
  assert.equal(connectRefusal({ mode: 'RECONNECT', sellerId: '2', shopSellerId: '1' }), 'different')
  assert.equal(connectRefusal({ mode: 'RECONNECT', sellerId: '2', shopSellerId: null }), null)
})

test('a new shop from a clean seller is allowed', () => {
  assert.equal(connectRefusal({ mode: 'NEW', sellerId: '5' }), null)
})

test('every refusal code has a sentence, and an unknown code has none', () => {
  for (const code of ['signin', 'no-seller', 'banned', 'different', 'taken', 'expired', 'failed', 'connected', 'reconnected', 'cancelled', 'closed']) {
    assert.equal(typeof CONNECT_MESSAGES[code], 'string', code)
    assert.equal(connectMessage(code), CONNECT_MESSAGES[code])
  }
  for (const bad of ['Call 9800000000 now', 'toString', '__proto__', '', null, 3]) assert.equal(connectMessage(bad), null, String(bad))
})
