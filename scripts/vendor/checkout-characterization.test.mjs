import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compareRecords, missingMails, normalize } from './checkout-characterization-rules.mjs'

const ORDER = 'k7x2m9q4w8e5r1t6y3u0i2op'

/** One raw scenario as the script records it, before normalizing. */
function raw(overrides = {}) {
  return {
    known: { [ORDER]: 'order-1', 'DZ1543697949-0042': 'DZ1543697949-<n>' },
    scenarios: [{
      name: 'guest-cod-one',
      mustMail: ['order-confirmed', 'admin-new-order'],
      status: 201,
      keys: ['magicLinkToken', 'orderCode', 'orderId', 'status'],
      answer: { orderId: ORDER, orderCode: 'DZ1543697949-0042', status: 'success', magicLinkToken: null },
      ordersCreated: 1,
      orders: [{
        id: ORDER, orderCode: 'DZ1543697949-0042', total: 549, deliveryCharge: 150, createdAt: '2026-12-02T10:11:12.345Z',
        updatedAt: '2026-12-02T10:11:13.000Z', email: 'chartest-guest@example.invalid',
        items: [{ id: 'itm1', orderId: ORDER, productId: 'p1', price: 399, quantity: 1 }],
      }],
      stock: { p1: -1 },
      dayRows: [{ shop_id: 'house', order_id: ORDER, day: '2026-12-02', buyer_key: 'phone:9800000001', counted: false }],
      inventoryLogs: [{ id: 'log1', productId: 'p1', quantity: -1, referenceId: ORDER, note: `Order ${ORDER.slice(0, 8).toUpperCase()}`, createdAt: '2026-12-02T10:11:12.400Z' }],
      mails: [
        { event: 'order-confirmed', to: ['chartest-guest@example.invalid'], subject: 'Order DZ1543697949-0042 confirmed', html: `<a href="http://localhost:3000/checkout/success/${ORDER}">see</a> eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.abc_DEF-123` },
        { event: 'admin-new-order', to: ['chartest-admin@example.invalid'], subject: 'New order', html: 'placed 2026-12-02T10:11:12.345Z' },
      ],
      courier: [],
      ...overrides,
    }],
  }
}

test('ids, order codes, tokens and times are normalized away', () => {
  const n = normalize(raw())
  const s = JSON.stringify(n)
  assert.doesNotMatch(s, new RegExp(ORDER))
  assert.doesNotMatch(s, new RegExp(ORDER.slice(0, 8).toUpperCase()))
  assert.doesNotMatch(s, /0042/)
  assert.doesNotMatch(s, /eyJ/)
  assert.doesNotMatch(s, /2026-12-02T/)
  assert.match(s, /DZ1543697949-<n>/)
  const order = n.scenarios[0].orders[0]
  assert.equal(order.id, '<order-1>')
  assert.equal(order.total, 549)
  assert.equal(order.items[0].id, '<id>')
  assert.equal(n.scenarios[0].dayRows[0].day, '<time>')
  assert.equal(n.scenarios[0].dayRows[0].order_id, '<order-1>')
  // Normalizing twice changes nothing more, and two runs that differ only in ids compare clean.
  assert.deepEqual(normalize(n), n)
  const other = JSON.parse(JSON.stringify(raw()).replaceAll(ORDER, 'zzzzzzzzzzzzzzzzzzzzzzzz').replaceAll(ORDER.slice(0, 8).toUpperCase(), 'ZZZZZZZZ'))
  other.known = { zzzzzzzzzzzzzzzzzzzzzzzz: 'order-1', 'DZ1543697949-0042': 'DZ1543697949-<n>' }
  assert.deepEqual(compareRecords(raw(), other), [])
})

test('a changed total is reported with its scenario', () => {
  const after = raw()
  after.scenarios[0].orders[0].total = 550
  const diffs = compareRecords(raw(), after)
  assert.equal(diffs.length, 1)
  assert.match(diffs[0], /guest-cod-one/)
  assert.match(diffs[0], /total/)
  assert.match(diffs[0], /549/)
  assert.match(diffs[0], /550/)
})

test('a missing mail is reported', () => {
  const after = raw()
  after.scenarios[0].mails = after.scenarios[0].mails.filter(m => m.event !== 'admin-new-order')
  const diffs = compareRecords(raw(), after)
  assert.ok(diffs.some(d => /guest-cod-one/.test(d) && /mails/.test(d)), diffs.join('\n'))
})

test('a scenario that must mail and captured nothing fails by itself', () => {
  assert.deepEqual(missingMails(raw()), [])
  const silent = raw({ mails: [] })
  const missing = missingMails(silent)
  assert.equal(missing.length, 2)
  assert.ok(missing.every(m => /guest-cod-one/.test(m)))
  assert.ok(missing.some(m => /admin-new-order/.test(m)))
  // A refusal declares no mail, and capturing none is then right.
  assert.deepEqual(missingMails(raw({ mustMail: [], mails: [] })), [])
})

test('a changed outbound courier request is reported', () => {
  const before = raw({ courier: [{ method: 'POST', path: '/api/method/logi360.api.create_order', body: { codAmount: 549 } }] })
  const after = raw({ courier: [{ method: 'POST', path: '/api/method/logi360.api.create_order', body: { codAmount: 600 } }] })
  const diffs = compareRecords(before, after)
  assert.equal(diffs.length, 1)
  assert.match(diffs[0], /courier/)
  assert.match(diffs[0], /codAmount/)
})

test('an extra orders row is reported', () => {
  const diffs = compareRecords(raw(), raw({ ordersCreated: 2 }))
  assert.ok(diffs.some(d => /ordersCreated/.test(d) && /1/.test(d) && /2/.test(d)), diffs.join('\n'))
})

test('an added key on the answer is reported as a difference', () => {
  const after = raw({ keys: ['magicLinkToken', 'orderCode', 'orderId', 'packages', 'status'] })
  const diffs = compareRecords(raw(), after)
  assert.ok(diffs.some(d => /keys/.test(d) && /packages/.test(d)), diffs.join('\n'))
  assert.ok(diffs.every(d => !d.startsWith('info:')))
})

test('an answer that is a whole order row gains the four package columns as information while they are null', () => {
  const row = { id: ORDER, orderCode: 'DZ1543697949-0042', paymentMethod: 'COD', createdAt: '2026-12-02T10:11:12.345Z', total: 549 }
  const before = raw({ keys: Object.keys(row).sort(), answer: { ...row } })
  const added = { shopId: null, checkoutId: null, packageNo: null, packageCount: null }
  const after = raw({ keys: [...Object.keys(row), ...Object.keys(added)].sort(), answer: { ...row, ...added } })
  const lines = compareRecords(before, after)
  assert.equal(lines.length, 4, lines.join('\n'))
  assert.ok(lines.every(l => l.startsWith('info:')), lines.join('\n'))

  // A value, another key, or the same key on an answer that is not an order row stays a difference.
  const set = raw({ keys: after.scenarios[0].keys, answer: { ...row, ...added, shopId: 'shop-1' } })
  assert.ok(compareRecords(before, set).some(l => !l.startsWith('info:') && /shopId/.test(l)))
  const other = raw({ keys: [...Object.keys(row), 'vendorId'].sort(), answer: { ...row, vendorId: null } })
  assert.ok(compareRecords(before, other).some(l => !l.startsWith('info:') && /vendorId/.test(l)))
  const placed = raw({ keys: ['magicLinkToken', 'orderCode', 'orderId', 'shopId', 'status'], answer: { ...raw().scenarios[0].answer, shopId: null } })
  assert.ok(compareRecords(raw(), placed).some(l => !l.startsWith('info:') && /shopId/.test(l)), 'the checkout answer must not grow')
})

test('a new column that is null on the order row is listed as information, and one that is not null is a difference', () => {
  const nulls = raw()
  Object.assign(nulls.scenarios[0].orders[0], { shopId: null, checkoutId: null, packageNo: null })
  const lines = compareRecords(raw(), nulls)
  assert.ok(lines.length > 0)
  assert.ok(lines.every(l => l.startsWith('info:')), lines.join('\n'))
  assert.ok(lines.some(l => /shopId/.test(l)))

  const set = raw()
  set.scenarios[0].orders[0].shopId = 'shop-1'
  const diffs = compareRecords(raw(), set).filter(l => !l.startsWith('info:'))
  assert.equal(diffs.length, 1)
  assert.match(diffs[0], /shopId/)
})

test('a scenario missing from the after run is reported', () => {
  const after = raw()
  after.scenarios = []
  assert.ok(compareRecords(raw(), after).some(d => /guest-cod-one/.test(d) && /missing/.test(d)))
})

test('the credentials the app sends a courier never reach a record', () => {
  const body = { client_id: 'dev_client', client_secret: 'very-secret-value', username: 'u@example.invalid', password: 'pw-value', api_key: 'k-value', api_secret: 's-value' }
  const n = normalize(raw({ courier: [{ method: 'POST', path: '/api/v1/auth/generate-access-token', body }] }))
  const text = JSON.stringify(n)
  for (const v of Object.values(body)) assert.ok(!text.includes(v), `${v} was recorded`)
  assert.deepEqual(n.scenarios[0].courier[0].body, Object.fromEntries(Object.keys(body).map(k => [k, '<secret>'])))
})

// The "before" for the delivery-partner work: recorded on the untouched code against the fake courier
// (node scripts/vendor/checkout-characterization.mjs --delivery ...). Tasks 3 and 4 compare against it.
const BEFORE = JSON.parse(readFileSync(new URL('./records/delivery-before.json', import.meta.url), 'utf8'))
const scenario = prefix => {
  const s = BEFORE.scenarios.find(x => x.name.startsWith(prefix))
  assert.ok(s, `no scenario starts with "${prefix}"`)
  return s
}

test('the delivery record pins coverage for a valley, an outside-valley and an uncovered address, and estimate', () => {
  const ids = s => s.answer.options.map(o => `${o.provider}:${o.charge}`)
  assert.deepEqual(ids(scenario('delivery 1:')), ['PICKNDROP:135', 'PATHAO:160', 'PATHAO:210'])
  assert.deepEqual(ids(scenario('delivery 2:')), ['PICKNDROP:135'])
  // A remote district still gets Pick & Drop's own fallback rate, and no courier call is made for it.
  assert.deepEqual(ids(scenario('delivery 3:')), ['PICKNDROP:250'])
  assert.deepEqual(scenario('delivery 3:').courier, [])
  assert.deepEqual(ids(scenario('delivery 6:')), ['STORE_PICKUP:50'])
  assert.deepEqual(ids(scenario('delivery 7:')), ['STORE_PICKUP:50'])
  for (const n of [1, 2, 3, 6, 7]) assert.deepEqual(scenario(`delivery ${n}:`).keys, ['errors', 'options'])
  for (const n of [4, 5]) {
    const s = scenario(`delivery ${n}:`)
    assert.deepEqual(s.keys, ['options'])
    assert.ok(s.answer.options.every(o => o.provider === 'PATHAO' || o.provider === 'PICKNDROP'))
  }
})

test('the delivery record pins assign-delivery and cancel-delivery for Pick & Drop and Pathao', () => {
  for (const n of [9, 10, 11, 13, 14, 15]) assert.equal(scenario(`delivery ${n}:`).status, 200)
  assert.equal(scenario('delivery 9:').answer.provider, 'PICKNDROP')
  assert.ok(Array.isArray(scenario('delivery 13:').answer.data.service_options))
  for (const n of [10, 14]) {
    const s = scenario(`delivery ${n}:`)
    assert.equal(s.answer.ok, true)
    assert.equal(s.orders[0].status, 'CONFIRMED')
    assert.deepEqual(s.mails.map(m => m.event), ['delivery-dispatched'])
  }
  assert.equal(scenario('delivery 10:').orders[0].shipping_provider, 'PICKNDROP')
  assert.ok(scenario('delivery 10:').courier.some(c => c.path.endsWith('create_order')))
  assert.ok(scenario('delivery 14:').courier.some(c => c.path === '/api/v1/ondemand/parcels?lang=en'))
  for (const n of [11, 15]) assert.equal(scenario(`delivery ${n}:`).answer.ok, true)
  assert.ok(scenario('delivery 11:').courier.some(c => c.path.endsWith('cancel_order')))
  assert.deepEqual(scenario('delivery 15:').courier.map(c => c.path), [
    '/api/v1/auth/generate-access-token', '/api/v1/ondemand/parcels/fakehash0001/cancel', '/api/method/logi360.api.cancel_order',
  ])
})

// Spec section 8: the customer's delivery charge is fixed when the order is placed.
const MONEY = ['delivery_charge', 'total', 'cod_amount']
const money = o => Object.fromEntries(MONEY.map(k => [k, o[k]]))

test('cancelling a booking (old format) keeps what the customer pays and clears the partner fields', () => {
  for (const [booked, cancelled] of [['delivery 10:', 'delivery 11:'], ['delivery 14:', 'delivery 15:']]) {
    const b = scenario(booked).orders[0]
    const c = scenario(cancelled).orders[0]
    assert.deepEqual(money(c), money(b), `${cancelled} keeps the charge set by ${booked}`)
    assert.ok(c.delivery_charge > 0)
    assert.equal(c.status, 'PENDING')
    for (const k of ['carrier_tracking_id', 'carrier_charge', 'pathao_order_id', 'pnd_order_id', 'pathao_hash', 'tracking_url']) assert.equal(c[k], null, k)
  }
})

test('a new-format booking leaves what the customer pays alone and saves what the partner charges', () => {
  const cases = [
    { placed: 'delivery 16:', booked: 'delivery 17:', cancelled: 'delivery 18:', provider: 'PICKNDROP', charge: 135, id: 'FAKE-PND-0001' },
    { placed: 'delivery 19:', booked: 'delivery 20:', cancelled: 'delivery 21:', provider: 'PATHAO', charge: 210, id: 'fakehash0001' },
  ]
  for (const c of cases) {
    const placed = scenario(c.placed).orders[0]
    const s = scenario(c.booked)
    assert.equal(s.status, 200, c.booked)
    assert.equal(s.answer.ok, true)
    assert.deepEqual(s.answer.booking, { ...s.answer.booking, provider: c.provider, trackingId: c.id, carrierCharge: c.charge })
    const b = s.orders[0]
    assert.deepEqual(money(b), money(placed), `${c.booked} must not change what the customer pays`)
    assert.equal(b.carrier_charge, c.charge)
    assert.equal(b.carrier_tracking_id, c.id)
    assert.equal(b.shipping_provider, c.provider)
    assert.equal(b.status, 'CONFIRMED')
    assert.deepEqual(s.mails.map(m => m.event), ['delivery-dispatched'])

    const x = scenario(c.cancelled)
    assert.equal(x.status, 200)
    assert.deepEqual(money(x.orders[0]), money(placed), `${c.cancelled} must not change what the customer pays`)
    assert.equal(x.orders[0].carrier_charge, null)
    assert.equal(x.orders[0].carrier_tracking_id, null)
  }
  // Pick & Drop books with the old columns written as before.
  const pnd = scenario('delivery 17:').orders[0]
  assert.equal(pnd.pnd_order_id, 'FAKE-PND-0001')
  assert.equal(pnd.pnd_attempts, 1)
  assert.deepEqual(scenario('delivery 17:').courier.map(c => c.path), ['/api/method/logi360.api.create_order'])
  assert.deepEqual(scenario('delivery 18:').courier.map(c => c.path), ['/api/method/logi360.api.cancel_order'])
  // Pathao asks a fresh estimate for the session id, books it, and is cancelled alone now its provider says Pathao.
  const pathao = scenario('delivery 20:').orders[0]
  assert.equal(pathao.pathao_order_id, 'FAKE001')
  assert.equal(pathao.pathao_hash, 'fakehash0001')
  assert.deepEqual(scenario('delivery 20:').courier.map(c => c.path).filter(p => !p.includes('access-token')),
    ['/api/v1/ondemand/parcels/estimation?lang=en', '/api/v1/ondemand/parcels?lang=en'])
  assert.deepEqual(scenario('delivery 21:').courier.map(c => c.path).filter(p => !p.includes('access-token')),
    ['/api/v1/ondemand/parcels/fakehash0001/cancel'])
})

test("changing the customer's delivery charge recalculates the total and writes a status-log line", () => {
  const before = scenario('delivery 21:').orders[0]
  const s = scenario('delivery 22:')
  assert.equal(s.status, 200)
  const o = s.orders[0]
  assert.equal(o.delivery_charge, 200)
  assert.equal(o.total, before.total - before.delivery_charge + 200)
  assert.equal(o.cod_amount, before.cod_amount)   // a COD order keeps codAmount null: only PARTIAL_COD is kept in step
  assert.equal(s.statusLogs.length, 1)
  assert.equal(s.statusLogs[0].raw_status, 'delivery_charge_changed')
  assert.match(s.statusLogs[0].comment, /from Rs 150 to Rs 200 .*: Chartest charge change$/)
  assert.deepEqual(s.courier, [])

  const bad = scenario('delivery 23:')
  assert.equal(bad.status, 400)
  assert.deepEqual(money(bad.orders[0]), money(o))
  assert.deepEqual(bad.statusLogs, [])
})

test('the delivery record holds no credential and no real address', () => {
  const text = JSON.stringify(BEFORE)
  assert.doesNotMatch(text, /dev_[0-9a-f]{12}/)
  assert.match(text, /"client_secret":"<secret>"/)
  assert.doesNotMatch(text, /http:\/\/(?!127\.0\.0\.1)/)
  assert.deepEqual(compareRecords(BEFORE, BEFORE), [])
})

// /api/shipping/quote on the fake courier (node scripts/vendor/checkout-characterization.mjs --quote ...).
// Express is left out of the partner lists: whether it is offered depends on the time of the run.
const QUOTE = JSON.parse(readFileSync(new URL('./records/quote.json', import.meta.url), 'utf8'))
const quoteStep = prefix => {
  const s = QUOTE.scenarios.find(x => x.name.startsWith(prefix))
  assert.ok(s, `no scenario starts with "${prefix}"`)
  return s
}
const partnerOptions = s => s.answer.options.filter(o => o.meta?.express !== true)

test('quote: a valley address gets all three partners, cheapest first, each with a signed token for its own option', () => {
  const s = quoteStep('quote 1:')
  assert.equal(s.status, 200)
  assert.deepEqual(s.keys, ['errors', 'needsArea', 'options', 'resolved'])
  const opts = partnerOptions(s)
  assert.deepEqual(opts.map(o => `${o.provider}:${o.charge}`), ['HELLOSERVICE:75', 'PICKNDROP:135', 'PATHAO:160', 'PATHAO:210'])
  for (let i = 1; i < opts.length; i++) assert.ok(opts[i - 1].finalCharge <= opts[i].finalCharge)
  assert.deepEqual(s.answer.resolved.hsn, { cityId: 9001, cityName: 'FAKE-KALANKI' })
  assert.deepEqual(s.answer.resolved.pnd, { branch: 'FAKE VALLEY HUB' })
  assert.equal(s.answer.resolved.inValley, true)
  assert.deepEqual(s.answer.needsArea, [])
  assert.deepEqual(s.answer.errors, [])
  for (const o of s.answer.options) {
    assert.equal(o.token.signed, true)
    const p = o.token.payload
    assert.deepEqual([p.provider, p.name, p.charge, p.finalCharge], [o.provider, o.name, o.charge, o.finalCharge])
    assert.deepEqual(p.dest, s.answer.resolved)
    assert.equal(typeof p.itemsHash, 'string')
  }
  // The cart's own parcel is what Pick & Drop is asked to price, not the default 1 kg box.
  const rate = s.courier.find(c => c.path.endsWith('get_delivery_rate'))
  assert.equal(rate.body.destination_branch, 'FAKE VALLEY HUB')
  assert.ok(rate.body.package_weight > 0 && rate.body.package_weight < 1)
})

test('quote: outside the valley, Pick & Drop and Hello Service at 150, no Pathao', () => {
  const s = quoteStep('quote 2:')
  assert.equal(s.status, 200)
  assert.deepEqual(partnerOptions(s).map(o => `${o.provider}:${o.charge}`), ['PICKNDROP:135', 'HELLOSERVICE:150'])
  assert.equal(s.answer.resolved.inValley, false)
  assert.deepEqual(s.answer.resolved.pnd, { branch: 'FAKE LAKESIDE' })
  assert.ok(!s.courier.some(c => c.path.includes('ondemand')), 'Pathao is not asked outside the valley')
})

test('quote: an address that matches nothing gets no partner option, only the courier fallback, and asks no partner', () => {
  const s = quoteStep('quote 3:')
  assert.equal(s.status, 200)
  assert.deepEqual(s.answer.options.map(o => `${o.provider}:${o.charge}`), ['COURIER:250'])
  assert.equal(s.answer.options[0].token.signed, true)
  assert.deepEqual(s.answer.needsArea, [])
  assert.deepEqual(s.courier, [])
})

test('quote: Pick & Drop down still returns the others, with an errors entry', () => {
  const s = quoteStep('quote 4:')
  assert.equal(s.status, 200)
  assert.equal(s.answer.errors.length, 1)
  assert.match(s.answer.errors[0], /^Pick & Drop: PnD rate 500/)
  const opts = partnerOptions(s)
  assert.ok(opts.some(o => o.provider === 'HELLOSERVICE' && o.charge === 75))
  assert.ok(opts.some(o => o.provider === 'PATHAO'))
  // Pick & Drop's own fallback table, marked estimated.
  assert.ok(opts.filter(o => o.provider === 'PICKNDROP').every(o => o.estimated === true))
})

test('quote: a bad mobile number and an unknown product are 400s that ask no partner', () => {
  const phone = quoteStep('quote 5:')
  assert.equal(phone.status, 400)
  assert.deepEqual(phone.answer, { error: 'Enter a 10-digit mobile number starting 98 or 97' })
  const unknown = quoteStep('quote 6:')
  assert.equal(unknown.status, 400)
  assert.deepEqual(unknown.keys, ['error'])
  for (const s of [phone, unknown]) assert.deepEqual(s.courier, [])
})

// /api/orders with a quote token (Task 12). The order body named charge 1, PATHAO, its own option
// and city; the token's values must be what was stored.
test('quote: an order with a valid token takes the charge, partner, option, destination and city from the token', () => {
  const s = quoteStep('quote 7:')
  assert.equal(s.status, 201)
  assert.equal(s.ordersCreated, 1)
  const o = s.orders[0]
  const p = s.option.token.payload
  assert.equal(p.provider, 'HELLOSERVICE')
  assert.equal(o.delivery_charge, p.finalCharge)
  assert.equal(o.shipping_provider, 'HELLOSERVICE')
  assert.equal(o.shipping_option, p.name)
  assert.equal(o.quoted_charge, p.charge)
  assert.deepEqual(o.delivery_dest, p.dest)
  assert.equal(o.city, p.dest.municipality)
  assert.equal(o.address, 'Fake Kalanki, Kathmandu')
  assert.equal(o.express_delivery, false)
  assert.equal(o.total, o.subtotal + p.finalCharge)
  // The confirmation mail shows the token's charge, not the 1 the body sent.
  const mail = s.mails.find(m => m.event === 'order-confirmed').html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  assert.match(mail, new RegExp(`Delivery Rs\\. ${p.finalCharge} Total`))
  assert.match(mail, /Shipping: Hello Service/)
})

test('quote: a tampered token and a token used with an extra item are refused with REQUOTE and place nothing', () => {
  for (const prefix of ['quote 8:', 'quote 9:']) {
    const s = quoteStep(prefix)
    assert.equal(s.status, 400)
    assert.deepEqual(s.answer, { error: 'Delivery price expired, please choose delivery again', code: 'REQUOTE' })
    assert.equal(s.ordersCreated, 0)
    assert.deepEqual(Object.values(s.stock).filter(n => n !== 0), [])
  }
})

test('quote: an old-format order without a token is placed as before, with no quoted charge or destination', () => {
  const s = quoteStep('quote 10:')
  assert.equal(s.status, 201)
  const o = s.orders[0]
  assert.deepEqual([o.delivery_charge, o.shipping_provider, o.shipping_option, o.city], [150, 'PICKNDROP', 'Pick & Drop', 'Kathmandu'])
  assert.equal(o.quoted_charge, null)
  assert.equal(o.delivery_dest, null)
  assert.equal(o.total, o.subtotal + 150)
})

test('quote: over the free-delivery threshold the customer pays finalCharge 0 and the partner charge is kept as quoted_charge', () => {
  const s = quoteStep('quote 11:')
  assert.equal(s.status, 201)
  const o = s.orders[0]
  const p = s.option.token.payload
  assert.equal(p.charge, 75)
  assert.equal(p.finalCharge, 0)
  assert.equal(s.option.freeReason, 'THRESHOLD')
  assert.equal(o.delivery_charge, 0)
  assert.equal(o.quoted_charge, 75)
  assert.notEqual(o.quoted_charge, o.delivery_charge)
  assert.equal(o.total, o.subtotal)
  assert.equal(o.shipping_provider, 'HELLOSERVICE')
})

test('the quote record holds no credential and no real address', () => {
  // The order steps' mails and item images carry the store's own public URLs (as the delivery
  // record's do); everything else must point at the fake only.
  const text = JSON.stringify(QUOTE, (k, v) => (k === 'html' || k === 'image' ? '<store content>' : v))
  assert.doesNotMatch(JSON.stringify(QUOTE), /dev_[0-9a-f]{12}/)
  assert.doesNotMatch(text, /dev_[0-9a-f]{12}/)
  assert.doesNotMatch(text, /https?:\/\/(?!127\.0\.0\.1)/)
  assert.deepEqual(compareRecords(QUOTE, QUOTE), [])
})
