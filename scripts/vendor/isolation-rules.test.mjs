import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import {
  PARK_KEYS, PARKED_PREFIX, TIER_WORDS, UPLOAD_SENTENCES, addedFiles, asksAgain, filesOf, inStockBelow, lookFieldIn, pairFault,
  quietRefusal, shapeFault, shopPrivateIn, storedFault, tierNameIn,
  ORDER_STATUSES, PACKER_FORBIDDEN_KEYS, appOrderFault, markerIn, packerKeyIn, pngPixel, publicOrderKeysIn, sealedColumnIn,
} from './isolation-rules.mjs'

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

// ── Shop appearance (marketplace look, Task 25) ─────────────────────────────

test('the upload sentences the check expects are the ones the route says', () => {
  const source = readFileSync(new URL('../../src/lib/catalog/shop-image.ts', import.meta.url), 'utf8')
  for (const name of ['type', 'tooLarge', 'busy', 'tooMany']) assert.ok(source.includes(`'${UPLOAD_SENTENCES[name]}'`), name)
  // These two are built in the source from the rules (2097152 bytes, 256 by 256).
  assert.ok(source.includes('`This file is larger than ${max / 1048576} MB.`') && source.includes('maxBytes: 2097152'))
  assert.ok(source.includes('`This picture is too small. A logo needs at least ${r.minWidth} by ${r.minHeight} pixels.`') && source.includes('minWidth: 256,  minHeight: 256'))
  assert.equal(UPLOAD_SENTENCES.tooBigLogo, 'This file is larger than 2 MB.')
  assert.equal(UPLOAD_SENTENCES.tooSmallLogo, 'This picture is too small. A logo needs at least 256 by 256 pixels.')
})

test('a look field of a shop in a public body is named, plain or escaped', () => {
  assert.equal(lookFieldIn('{"shop":{"id":"s","name":"A","slug":"a","logo":null,"accent":null},"supplier":null}'), 'accent')
  assert.equal(lookFieldIn('{"shop":{"id":"s","slug":"a","logo":"/uploads/images/shop-s-logo-1.webp","accent":"teal"}}'), 'accent')
  assert.equal(lookFieldIn('self.__next_f.push([1,"{\\"logo\\":null,\\"accent\\":\\"plum\\"}"])'), 'accent')
  assert.equal(lookFieldIn('{"banner":null}'), 'banner')
  assert.equal(lookFieldIn('{"banner":"/uploads/images/shop-s-banner-1.webp"}'), 'banner')
  assert.equal(lookFieldIn('self.__next_f.push([1,"{\\"pageTemplate\\":\\"front\\"}"])'), 'pageTemplate')
})

test('the store\'s own theme and announcement strip are not a shop\'s look', () => {
  // As every page carries them (the theme's palette and wordmark, the strip's settings).
  assert.equal(lookFieldIn('lette\\":{\\"dominant\\":\\"#F4F6FF\\",\\"secondary\\":\\"#FFFFFF\\",\\"accent\\":\\"#16A34A\\"},\\"font'), null)
  assert.equal(lookFieldIn('gh3fxap3x2.png\\",\\"brandSplit\\":{\\"primary\\":\\"Bala\\",\\"accent\\":\\"pasa\\"}},\\"$1f\\"'), null)
  assert.equal(lookFieldIn('[\\"$\\",\\"$L186\\",null,{\\"banner\\":{\\"enabled\\":true,\\"text\\":\\"x\\"}}]'), null)
  assert.equal(lookFieldIn('{"name":"A","logo":"/x.png","accentHex":"#fff","banners":[],"storeBanner":"x"}'), null)
  assert.equal(lookFieldIn('<p>The accent of the banner is a page template.</p>'), null)
})

test('the files of one shop and kind are picked out of the uploads folder', () => {
  const files = ['shop-abc-logo-1a.webp', 'shop-abc-logo-2b.webp', 'shop-abc-banner-1a.webp', 'shop-abcd-logo-9z.webp', 'logo.png']
  assert.deepEqual(filesOf(files, 'abc', 'logo'), ['shop-abc-logo-1a.webp', 'shop-abc-logo-2b.webp'])
  assert.deepEqual(filesOf(files, 'abc', 'banner'), ['shop-abc-banner-1a.webp'])
  assert.deepEqual(filesOf(files, 'zzz', 'logo'), [])
})

test('what a refused upload left in the folder is named', () => {
  assert.deepEqual(addedFiles(['a', 'b'], ['a', 'b']), [])
  assert.deepEqual(addedFiles(['a'], ['b', 'a', 'c']), ['b', 'c'])
  assert.deepEqual(addedFiles(['a', 'b'], ['a']), [])
})

test('a stored picture must be WebP of the stated size with no metadata', () => {
  const fine = { format: 'webp', width: 512, height: 512 }
  assert.equal(storedFault(fine, { width: 512, height: 512 }), null)
  assert.match(storedFault({ ...fine, format: 'png' }, { width: 512, height: 512 }), /png/)
  assert.match(storedFault({ ...fine, width: 600 }, { width: 512, height: 512 }), /600 by 512/)
  for (const key of ['exif', 'icc', 'xmp', 'iptc']) {
    assert.match(storedFault({ ...fine, [key]: Buffer.from('x') }, { width: 512, height: 512 }), new RegExp(key), key)
  }
})

test('two uploads at the same moment: one accepted, the other busy or accepted after it', () => {
  const ok = { status: 200, error: null }, busy = { status: 429, error: UPLOAD_SENTENCES.busy }
  assert.equal(pairFault(ok, busy), null)
  assert.equal(pairFault(busy, ok), null)
  assert.equal(pairFault(ok, ok), null)
  assert.match(pairFault(busy, busy), /neither/)
  assert.match(pairFault(ok, { status: 429, error: UPLOAD_SENTENCES.tooMany }), /429/)
  assert.match(pairFault(ok, { status: 500, error: null }), /500/)
})

// ── Vendor selling ──────────────────────────────────────────────────────────

test('a packer\'s body with commissionPaisa nested three levels down is caught', () => {
  const body = { orders: [{ id: 'o1', items: [{ name: 'x', money: { commissionPaisa: 500 } }] }] }
  assert.equal(packerKeyIn(body), 'commissionPaisa')
  for (const key of PACKER_FORBIDDEN_KEYS) assert.equal(packerKeyIn({ a: { b: { c: { [key]: 1 } } } }), key, key)
})

test('a packer\'s body with the customer\'s name, phone and address and no money passes', () => {
  assert.equal(packerKeyIn({ orders: [{ id: 'o1', name: 'Buyer', phone: '9800000001', address: 'Street', items: [{ price: 450, quantity: 1 }] }] }), null)
  assert.equal(packerKeyIn(null), null)
  assert.equal(packerKeyIn('text'), null)
})

test('a body with a sealed courier column is caught under either spelling', () => {
  for (const key of ['credentialsEnc', 'credentials_enc', 'webhookSecretEnc', 'webhook_secret_enc']) {
    assert.equal(sealedColumnIn(`{"account":{"${key}":"v1.x"}}`), key, key)
    assert.equal(sealedColumnIn(`<script>self.__next_f.push([1,"{\\"${key}\\":null}"])</script>`), key, `${key} escaped`)
  }
  assert.equal(sealedColumnIn('{"credentials":"set","webhook":"on"}'), null)
})

test('an order row with the six known statuses passes and one with RETURNED fails', () => {
  const row = status => ({ id: 'o1', subtotal: 450, deliveryCharge: 100, total: 550, status, items: [{ id: 'i1', name: 'x', price: 450, quantity: 1 }] })
  assert.deepEqual(ORDER_STATUSES, ['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'])
  for (const status of ORDER_STATUSES) assert.equal(appOrderFault(row(status)), null, status)
  assert.match(appOrderFault(row('RETURNED')), /status/)
})

test('an order row the app cannot parse, or one that says what the seller pays, is named', () => {
  const good = { id: 'o1', subtotal: 450, deliveryCharge: 100, total: 550, status: 'PENDING', items: [{ id: 'i1', name: 'x', price: 450, quantity: 1 }] }
  assert.match(appOrderFault({ ...good, total: '550' }), /total/)
  assert.match(appOrderFault({ ...good, items: [{ ...good.items[0], quantity: 1.5 }] }), /quantity/)
  assert.match(appOrderFault({ ...good, items: [{ ...good.items[0], id: undefined }] }), /id/)
  assert.match(appOrderFault({ ...good, commissionPaisa: 0 }), /commissionPaisa/)
  assert.match(appOrderFault({ ...good, settlement: 'HELD' }), /settlement/)
  assert.match(appOrderFault({ ...good, stage: 'NEW' }), /stage/)
})

test('a marker is found in a body as typed, JSON-escaped or URL-encoded', () => {
  assert.equal(markerIn('{"address":"isocheck-buyer-leak"}', ['isocheck-buyer-leak', 'Isocheck Buyername']), 'isocheck-buyer-leak')
  assert.equal(markerIn('name=Isocheck%20Buyername', ['Isocheck Buyername']), 'Isocheck Buyername')
  assert.equal(markerIn('nothing here', ['Isocheck Buyername', '', null]), null)
})

test('the keys of a public answer about a vendor order that name the customer or the row are found at any depth', () => {
  assert.deepEqual(publicOrderKeysIn({ order: { orderCode: 'BPS-1', timeline: [{ status: 'NEW' }] } }), [])
  assert.deepEqual(publicOrderKeysIn({ order: { id: 'o1', orderCode: 'BPS-1', customer: { customerName: 'x', phone: '1' } } }).sort(), ['customerName', 'id', 'phone'])
  assert.deepEqual(publicOrderKeysIn([{ address: 'x', email: 'y' }]).sort(), ['address', 'email'])
})

test('a one-pixel PNG is a real PNG, and two colours give two different files', () => {
  const a = pngPixel([255, 255, 255], deflateSync), b = pngPixel([0, 0, 0], deflateSync)
  assert.deepEqual([...a.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  assert.equal(a.subarray(12, 16).toString('ascii'), 'IHDR')
  assert.equal(a.readUInt32BE(16), 1)
  assert.equal(a.readUInt32BE(20), 1)
  assert.equal(a.subarray(-8, -4).toString('ascii'), 'IEND')
  assert.notDeepEqual(a, b)
})
