import test from 'node:test'
import assert from 'node:assert/strict'
import { authorizeUrl, exchangeCode, sellerIdFromToken, shopNameFromSeller, AUTHORIZE_URL } from './oauth.mjs'

const NOW = Date.UTC(2026, 11, 10)
const REDIRECT = 'https://balapasa.com.np/api/daraz/callback'

test('authorizeUrl carries the app key, the encoded redirect URI and the state', () => {
  const url = authorizeUrl({ appKey: '500123', redirectUri: REDIRECT, state: 'abc.def' })
  assert.ok(url.startsWith(`${AUTHORIZE_URL}?`))
  assert.ok(url.includes('client_id=500123'))
  assert.ok(url.includes(`redirect_uri=${encodeURIComponent(REDIRECT)}`))
  assert.ok(url.includes('state=abc.def'))
  const q = new URL(url).searchParams
  assert.equal(q.get('response_type'), 'code')
  assert.equal(q.get('force_auth'), 'true')
  assert.equal(q.get('redirect_uri'), REDIRECT)
})

test('authorizeUrl refuses to build a link with no app key or redirect URI', () => {
  assert.throws(() => authorizeUrl({ appKey: '', redirectUri: REDIRECT, state: 's' }))
  assert.throws(() => authorizeUrl({ appKey: 'k', redirectUri: '', state: 's' }))
})

const tokenAnswer = {
  code: '0',
  access_token: 'acc-1', refresh_token: 'ref-1', expires_in: 2592000, refresh_expires_in: 15552000,
  account: 'ram@example.com', account_platform: 'seller_center', country: 'np',
  country_user_info: [{ country: 'np', seller_id: '300123', user_id: '900123', short_code: 'NP1AB' }],
}

test('exchangeCode posts the code to /auth/token/create and maps tokens, seller id and shop name', async () => {
  const posts = [], gets = []
  const post = async (path, params) => { posts.push([path, params]); return tokenAnswer }
  const get = async (path, params, opts) => { gets.push([path, opts.accessToken]); return { code: '0', data: { seller_id: 300123, name: 'Ram Gadgets', email: 'ram@example.com' } } }
  const r = await exchangeCode('the-code', { post, get, now: NOW })
  assert.deepEqual(posts, [['/auth/token/create', { code: 'the-code' }]])
  assert.deepEqual(gets, [['/seller/get', 'acc-1']])
  assert.equal(r.sellerId, '300123')
  assert.equal(r.accountName, 'Ram Gadgets')
  assert.deepEqual(r.tokens, { accessToken: 'acc-1', refreshToken: 'ref-1', expiresAt: NOW + 2592000 * 1000, refreshExpiresAt: NOW + 15552000 * 1000 })
})

test('exchangeCode falls back to country_user_info when /seller/get fails, and never names a shop after the login email', async () => {
  const post = async () => tokenAnswer
  const get = async () => { throw new Error('Daraz /seller/get: HTTP 500') }
  const r = await exchangeCode('c', { post, get, now: NOW })
  assert.equal(r.sellerId, '300123')
  assert.equal(r.accountName, '', 'no name: the callback names a new shop itself and a reconnect keeps the stored name')
})

test('exchangeCode refuses an answer that names no seller', async () => {
  const post = async () => ({ ...tokenAnswer, country_user_info: [] })
  const get = async () => ({ data: {} })
  await assert.rejects(exchangeCode('c', { post, get, now: NOW }), /which seller/)
})

test('exchangeCode refuses a missing code and a token answer without tokens', async () => {
  await assert.rejects(exchangeCode('', { post: async () => tokenAnswer, get: async () => ({}) }), /no authorization code/)
  await assert.rejects(exchangeCode('c', { post: async () => ({ code: '0' }), get: async () => ({}) }), /access_token/)
})

test('sellerIdFromToken: the Nepal entry, else the only entry, else nothing', () => {
  assert.equal(sellerIdFromToken({ country_user_info: [{ country: 'bd', seller_id: '1' }, { country: 'NP', seller_id: '2' }] }), '2')
  assert.equal(sellerIdFromToken({ country_user_info: [{ country: 'xx', seller_id: 7 }] }), '7')
  assert.equal(sellerIdFromToken({ country_user_info: [{ country: 'bd', seller_id: '1' }, { country: 'pk', seller_id: '2' }] }), null)
  assert.equal(sellerIdFromToken({}), null)
})

test('shopNameFromSeller strips < and >, trims, and gives nothing for an empty or email name', () => {
  assert.equal(shopNameFromSeller('  <b>Ram</b>  Gadgets '), 'bRam/b Gadgets')
  assert.equal(shopNameFromSeller(''), '')
  assert.equal(shopNameFromSeller('ram@example.com'), '')
  assert.equal(shopNameFromSeller('x'.repeat(200)).length, 80)
})
