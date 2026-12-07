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

test('the delivery record holds no credential and no real address', () => {
  const text = JSON.stringify(BEFORE)
  assert.doesNotMatch(text, /dev_[0-9a-f]{12}/)
  assert.match(text, /"client_secret":"<secret>"/)
  assert.doesNotMatch(text, /http:\/\/(?!127\.0\.0\.1)/)
  assert.deepEqual(compareRecords(BEFORE, BEFORE), [])
})
