import test from 'node:test'
import assert from 'node:assert/strict'
import { PARK_KEYS, PARKED_PREFIX, TIER_WORDS, asksAgain, inStockBelow, quietRefusal, shapeFault, shopPrivateIn, tierNameIn } from './isolation-rules.mjs'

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

test('a tier name in a public body is found, as a label or as a key', () => {
  for (const words of TIER_WORDS) assert.equal(tierNameIn(`<p>${words}</p>`), words, words)
  assert.equal(tierNameIn('<span>top SELLER</span>'), 'Top seller')
  assert.equal(tierNameIn('{"id":"s1","tier":"TOP"}'), '"tier"')
  // A page carries its data with the quotes escaped.
  assert.equal(tierNameIn('self.__next_f.push([1,"{\\"tier\\":\\"NEW\\"}"])'), '"tier"')
})

test('ordinary words of a store are not a tier name', () => {
  assert.equal(tierNameIn('{"name":"Best sellers","tiers":3,"sort":"best","frontier":"x"}'), null)
  assert.equal(tierNameIn('New sellers are welcome. Top selling this week. Trusted by sellers.'), null)
  assert.equal(tierNameIn(''), null)
})

test('a private key of a shop in a public body is named', () => {
  for (const key of ['pickupAddress', 'pickup_address', 'pricePercent', 'price_percent', 'dailyOrderLimit', 'daily_order_limit', 'tokensEnc', 'tokens_enc', 'accessToken', 'refreshToken']) {
    assert.equal(shopPrivateIn(`{"${key}":1}`), key, key)
  }
})

test('a private value of a shop in a public body is named, whatever key carries it', () => {
  assert.equal(shopPrivateIn('<p>Call 9800000042</p>', { values: ['ISO Pickup Lane', '9800000042'] }), '9800000042')
  assert.equal(shopPrivateIn('{"a":"ISO Pickup Lane 1"}', { values: ['ISO Pickup Lane', '9800000042'] }), 'ISO Pickup Lane')
  // A value that was never set is not looked for.
  assert.equal(shopPrivateIn('{"a":""}', { values: ['', null] }), null)
})

test('a phone or a note key is private in a JSON answer about a shop, and not in a page, which carries the store\'s own phone', () => {
  assert.equal(shopPrivateIn('{"shops":[{"name":"A","phone":null}]}', { json: true }), '"phone"')
  assert.equal(shopPrivateIn('{"shops":[{"name":"A","notes":"x"}]}', { json: true }), '"notes"')
  assert.equal(shopPrivateIn('<script>{"phone":"01-5550000"}</script>'), null)
  assert.equal(shopPrivateIn('{"shops":[{"id":"s1","name":"A","slug":"a","followers":2,"takingOrders":true}]}', { json: true }), null)
})

test('a sold-out product at the end of a list has no in-stock product below it', () => {
  assert.deepEqual(inStockBelow(['a', 'b', 'out', 'gone'], 'out', ['a', 'b']), [])
  assert.deepEqual(inStockBelow(['a', 'out'], 'out', ['a']), [])
})

test('in-stock products listed after a sold-out one are named', () => {
  assert.deepEqual(inStockBelow(['a', 'out', 'b', 'gone', 'c'], 'out', ['a', 'b', 'c']), ['b', 'c'])
})

test('a sold-out product that is not in the list at all proves nothing', () => {
  assert.equal(inStockBelow(['a', 'b'], 'out', ['a', 'b']), null)
  assert.equal(inStockBelow([], 'out', []), null)
})

test('a read that the server answered with 500 is asked once more, and only once', () => {
  assert.equal(asksAgain({ method: 'GET', status: 500, tries: 1 }), true)
  assert.equal(asksAgain({ method: 'GET', status: 500, tries: 2 }), false)
})

test('a write is never sent twice, and no other answer is asked again', () => {
  for (const method of ['POST', 'PATCH', 'DELETE', 'PUT']) assert.equal(asksAgain({ method, status: 500, tries: 1 }), false, method)
  for (const status of [200, 401, 403, 404, 409, 502, 503]) assert.equal(asksAgain({ method: 'GET', status, tries: 1 }), false, String(status))
})
