import test from 'node:test'
import assert from 'node:assert/strict'
import { PARK_KEYS, PARKED_PREFIX, quietRefusal, shapeFault } from './isolation-rules.mjs'

const good = { id: 'p1', price: 450, stock: 3, reviewCount: 0, images: ['/a.png'], tags: [] }

test('a product as the apps expect it has no fault', () => {
  assert.equal(shapeFault(good), null)
  assert.equal(shapeFault({ ...good, stock: 0, tags: ['new'], images: [] }), null)
})

test('a price that is zero, null, negative or text is a fault', () => {
  for (const price of [0, null, -5, '450', undefined, NaN]) {
    assert.match(shapeFault({ ...good, price }), /price/, String(price))
  }
})

test('a stock or review count that is not a whole number is a fault', () => {
  assert.match(shapeFault({ ...good, stock: 2.5 }), /stock/)
  assert.match(shapeFault({ ...good, stock: null }), /stock/)
  assert.match(shapeFault({ ...good, stock: '3' }), /stock/)
  assert.match(shapeFault({ ...good, reviewCount: null }), /reviewCount/)
  assert.match(shapeFault({ ...good, reviewCount: 1.5 }), /reviewCount/)
})

test('images and tags must be lists of text with no nulls', () => {
  assert.match(shapeFault({ ...good, images: null }), /images/)
  assert.match(shapeFault({ ...good, images: ['/a.png', null] }), /images/)
  assert.match(shapeFault({ ...good, tags: 'new' }), /tags/)
  assert.match(shapeFault({ ...good, tags: [1] }), /tags/)
})

test('the short shape of a lookup by slugs carries no stock or tags and is not asked for them', () => {
  const short = { id: 'p1', price: 450, reviewCount: 2, images: ['/a.png'] }
  assert.equal(shapeFault(short, { short: true }), null)
  assert.match(shapeFault(short), /stock/)
  assert.match(shapeFault({ ...short, price: 0 }, { short: true }), /price/)
})

test('something that is not a product at all is a fault, and the fault names the product', () => {
  assert.match(shapeFault(null), /not an object/)
  assert.match(shapeFault({ ...good, price: 0 }), /p1/)
})

test('test orders may be placed when nothing can send a message', () => {
  assert.equal(quietRefusal({ env: {}, settingKeys: ['STORE_EMAIL', 'RESEND_API_KEY'] }), null)
  // A placeholder value is what the app itself treats as not set.
  assert.equal(quietRefusal({ env: { WHATSAPP_ACCESS_TOKEN: 'your-token-here', WA_NOTIFY_URL: '' }, settingKeys: [] }), null)
})

test('a setting that sends a message and is still in place refuses the orders', () => {
  for (const key of PARK_KEYS) {
    assert.match(quietRefusal({ env: {}, settingKeys: [key] }), new RegExp(key), key)
  }
})

test('a setting that was set aside does not refuse', () => {
  assert.equal(quietRefusal({ env: {}, settingKeys: PARK_KEYS.map(k => PARKED_PREFIX + k) }), null)
})

test('what the environment configures cannot be set aside, so it refuses', () => {
  assert.match(quietRefusal({ env: { WHATSAPP_ACCESS_TOKEN: 'EAAB' }, settingKeys: [] }), /WHATSAPP_ACCESS_TOKEN/)
  assert.match(quietRefusal({ env: { WA_NOTIFY_URL: 'http://bot', WA_NOTIFY_TOKEN: 't' }, settingKeys: [] }), /WA_NOTIFY_URL/)
  assert.match(quietRefusal({ env: { FCM_PRIVATE_KEY: 'k' }, settingKeys: [] }), /FCM_PRIVATE_KEY/)
})

test('push to staff phones refuses even from the database: the app remembers it for half a minute', () => {
  assert.match(quietRefusal({ env: {}, settingKeys: ['FCM_PRIVATE_KEY'] }), /FCM_PRIVATE_KEY/)
  assert.ok(!PARK_KEYS.includes('FCM_PRIVATE_KEY'))
})
