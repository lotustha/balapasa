import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fixtureFor, startFakeCourier } from './fake-courier.mjs'
import { postPickupNotification } from '../../src/lib/delivery/pnd-pickup-client.ts'
import { mapPndPolledStatus, pndPolledCurrentStatus } from '../../src/lib/tracking-map.ts'

test('the fake answers what the house path calls, each from its fixture', () => {
  const cases = [
    ['GET', '/api/method/logi360.api.get_branches', 'pnd-branches'],
    ['POST', '/api/method/logi360.api.get_delivery_rate', 'pnd-rate'],
    ['POST', '/api/method/logi360.api.create_order', 'pnd-create'],
    ['PUT', '/api/method/logi360.api.cancel_order', 'pnd-cancel'],
    ['GET', '/api/method/logi360.api.get_order_details?order_id=FAKE-PND-0001', 'pnd-order-details'],
    ['GET', '/api/method/logi360.api.get_order_details?order_id=FAKE-PND-0002', 'pnd-order-details-delivered'],
    ['POST', '/api/v2/method/logi360.api.pickup_notification', 'pnd-pickup-notification'],
    ['POST', '/api/v1/auth/generate-access-token', 'pathao-token'],
    ['POST', '/api/v1/ondemand/parcels/estimation?lang=en', 'pathao-estimate'],
    ['POST', '/api/v1/ondemand/parcels?lang=en', 'pathao-create'],
    ['POST', '/api/v1/ondemand/parcels/fakehash0001/cancel', 'pathao-cancel'],
    ['GET', '/api/v1/ondemand/parcels/fakehash0001?user_type=user&localization=en', 'pathao-parcel'],
  ]
  for (const [method, path, name] of cases) assert.equal(fixtureFor(method, path), name, `${method} ${path}`)
})

test('the fake answers the ten Hello Service calls', () => {
  const cases = [
    ['GET', '/api/service/v1/parcel-types', 'hsn-parcel-types'],
    ['GET', '/api/service/v1/statuses', 'hsn-statuses'],
    ['GET', '/api/service/v1/cities?per_page=100&page=1', 'hsn-cities-1'],
    ['GET', '/api/service/v1/cities?page=2&per_page=100', 'hsn-cities-2'],
    ['GET', '/api/service/v1/shops', 'hsn-shops'],
    ['POST', '/api/service/v1/parcel/store', 'hsn-create'],
    ['POST', '/api/service/v1/parcel/bulk-status', 'hsn-bulk-status'],
    ['GET', '/api/service/v1/parcel/comments?tracking_id=HSFAKE0001', 'hsn-comments'],
    ['POST', '/api/service/v1/parcel/comment', 'hsn-empty'],
    ['POST', '/api/service/v1/parcel/webhook/setup', 'hsn-empty'],
    ['GET', '/api/service/v1/parcel/get-label/HSFAKE0001', 'hsn-label'],
  ]
  for (const [method, path, name] of cases) assert.equal(fixtureFor(method, path), name, `${method} ${path}`)
  // The shops call answers 404 when the request asks for the merchant without an API shop.
  assert.equal(fixtureFor('GET', '/api/service/v1/shops', { 'x-fake-noshop': '1' }), 'hsn-noshop')
  assert.equal(fixtureFor('GET', '/api/service/v1/cities?page=3'), 'hsn-cities-2')
})

test('Hello Service answers: 404 for no shop, HTML for a label', async () => {
  const fake = await startFakeCourier({ port: 0 })
  try {
    const base = `http://127.0.0.1:${fake.port}`
    const shops = await fetch(`${base}/api/service/v1/shops`, { headers: { 'X-FAKE-NOSHOP': '1', 'X-API-SECRET': 'FAKE-SECRET' } })
    assert.equal(shops.status, 404)
    assert.deepEqual(await shops.json(), { success: false, message: 'Contact Hello Service Support' })
    const label = await fetch(`${base}/api/service/v1/parcel/get-label/HSFAKE0001`)
    assert.equal(label.status, 200)
    assert.match(label.headers.get('content-type'), /text\/html/)
    assert.match(await label.text(), /HSFAKE0001/)
    assert.doesNotMatch(JSON.stringify(await (await fetch(`${base}/_requests`)).json()), /SECRET/)
  } finally {
    await fake.close()
  }
})

test('Hello Service bulk-status answers a status set through /_hsn-status until it is cleared', async () => {
  const fake = await startFakeCourier({ port: 0 })
  try {
    const base = `http://127.0.0.1:${fake.port}`
    const bulk = async () => {
      const r = await fetch(`${base}/api/service/v1/parcel/bulk-status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tracking_ids: ['HSFAKE0001', 'HSFAKE9999'] }) })
      return Object.fromEntries((await r.json()).data.parcels.map(p => [p.tracking_id, p.status]))
    }
    assert.deepEqual(await bulk(), { HSFAKE0001: 'picked_up', HSFAKE9999: null })
    assert.equal((await fetch(`${base}/_hsn-status`, { method: 'POST', body: JSON.stringify({ HSFAKE0001: 'delivered' }) })).status, 200)
    assert.deepEqual(await bulk(), { HSFAKE0001: 'delivered', HSFAKE9999: null })
    // Forgetting the requests keeps the status; only DELETE /_hsn-status clears it.
    await fetch(`${base}/_requests`, { method: 'DELETE' })
    assert.equal((await bulk()).HSFAKE0001, 'delivered')
    assert.equal((await fetch(`${base}/_hsn-status`, { method: 'POST', body: '{"HSFAKE0001": 5}' })).status, 400)
    assert.equal((await fetch(`${base}/_hsn-status`, { method: 'DELETE' })).status, 200)
    assert.equal((await bulk()).HSFAKE0001, 'picked_up')
    // The control calls are not courier requests.
    assert.ok((await (await fetch(`${base}/_requests`)).json()).every(r => r.path === '/api/service/v1/parcel/bulk-status'))
  } finally {
    await fake.close()
  }
})

test('Pick & Drop get_order_details answers in the documented shape, and a status set through /_pnd-status', async () => {
  const fake = await startFakeCourier({ port: 0 })
  try {
    const base = `http://127.0.0.1:${fake.port}`
    const details = async id => (await (await fetch(`${base}/api/method/logi360.api.get_order_details?order_id=${id}`)).json()).message.data[0]
    // The saved doc's shape: data[] of records with status and status_logs[].
    const open = await details('FAKE-PND-0001')
    assert.equal(open.status, 'Open')
    assert.equal(pndPolledCurrentStatus(open), 'Open')
    assert.deepEqual(mapPndPolledStatus(open.status), { stage: null, flag: false, label: 'Open' })
    const walked = await details('FAKE-PND-0002')
    assert.deepEqual(walked.status_logs.map(l => l.status), ['Open', 'Received', 'Processing in Branch', 'Sent for Delivery', 'Delivered'])
    for (const l of walked.status_logs) assert.ok(mapPndPolledStatus(l.status), l.status)
    assert.equal(mapPndPolledStatus(pndPolledCurrentStatus(walked)).stage, 'DELIVERED')

    assert.equal((await fetch(`${base}/_pnd-status`, { method: 'POST', body: JSON.stringify({ 'FAKE-PND-0007': 'Sent for Delivery' }) })).status, 200)
    const moved = await details('FAKE-PND-0007')
    assert.equal(moved.order_name, 'FAKE-PND-0007')
    assert.equal(moved.status, 'Sent for Delivery')
    assert.equal(moved.status_logs.at(-1).status, 'Sent for Delivery')
    assert.equal((await details('FAKE-PND-0001')).status, 'Open')
    assert.equal((await fetch(`${base}/_pnd-status`, { method: 'POST', body: '{"FAKE-PND-0007": 5}' })).status, 400)
    assert.equal((await fetch(`${base}/_pnd-status`, { method: 'DELETE' })).status, 200)
    assert.equal((await details('FAKE-PND-0007')).status, 'Open')
    // The control calls are not courier requests.
    assert.ok((await (await fetch(`${base}/_requests`)).json()).every(r => r.path.startsWith('/api/method/logi360.api.get_order_details')))
  } finally {
    await fake.close()
  }
})

test('Pick & Drop is down through /_pnd-fail: only its rate call answers 500, until cleared', async () => {
  const fake = await startFakeCourier({ port: 0 })
  try {
    const base = `http://127.0.0.1:${fake.port}`
    const rate = () => fetch(`${base}/api/method/logi360.api.get_delivery_rate`, { method: 'POST', body: '{}' })
    const branches = () => fetch(`${base}/api/method/logi360.api.get_branches`)
    assert.equal((await rate()).status, 200)
    assert.equal((await fetch(`${base}/_pnd-fail`, { method: 'POST' })).status, 200)
    assert.equal((await rate()).status, 500)
    assert.equal((await branches()).status, 200)
    assert.equal((await fetch(`${base}/_pnd-fail`, { method: 'DELETE' })).status, 200)
    const back = await rate()
    assert.equal(back.status, 200)
    assert.equal((await back.json()).message.data.delivery_amount, 135)
    // The control calls are not courier requests.
    assert.ok((await (await fetch(`${base}/_requests`)).json()).every(r => r.path.startsWith('/api/method/')))
  } finally {
    await fake.close()
  }
})

test('the Pick & Drop pickup client: success, and a 4xx becomes the thrown error', async () => {
  const fake = await startFakeCourier({ port: 0 })
  try {
    const cfg = { baseUrl: `http://127.0.0.1:${fake.port}`, apiKey: 'FAKE-KEY', apiSecret: 'FAKE-SECRET' }
    const ok = await postPickupNotification(cfg, 'FAKE Kupantool, Lalitpur')
    assert.deepEqual(ok, { ok: true, message: 'Pickup notification created successfully.' })
    await assert.rejects(postPickupNotification(cfg, 'FAKE-BAD-ADDRESS'), { message: 'PnD pickup 400: Vendor address not found' })
    const sent = await (await fetch(`${cfg.baseUrl}/_requests`)).json()
    assert.deepEqual(sent.map(r => [r.method, r.path, r.body]), [
      ['POST', '/api/v2/method/logi360.api.pickup_notification', { vendor_address: 'FAKE Kupantool, Lalitpur' }],
      ['POST', '/api/v2/method/logi360.api.pickup_notification', { vendor_address: 'FAKE-BAD-ADDRESS' }],
    ])
    assert.doesNotMatch(JSON.stringify(sent), /FAKE-SECRET/)
  } finally {
    await fake.close()
  }
})

test('anything else is not the fake\'s: the business address too, so a settings save writes nothing back', () => {
  assert.equal(fixtureFor('GET', '/api/method/logi360.api.business_address'), null)
  assert.equal(fixtureFor('DELETE', '/api/method/logi360.api.create_order'), null)
  assert.equal(fixtureFor('GET', '/'), null)
})

test('every fixture is invented: its ids say FAKE and it names no real address or phone', () => {
  const dir = new URL('./fixtures/courier/', import.meta.url)
  const files = readdirSync(dir).filter(f => f.endsWith('.json'))
  assert.equal(files.length, 23)
  for (const f of files) {
    const text = readFileSync(new URL(f, dir), 'utf8')
    JSON.parse(text)
    assert.doesNotMatch(text, /https:\/\//, f)
    assert.doesNotMatch(text, /@/, f)
    for (const phone of text.match(/\b9[78]\d{8}\b/g) ?? []) assert.equal(phone, '9800000000', f)
  }
  const ids = readFileSync(new URL('pnd-create.json', dir), 'utf8') + readFileSync(new URL('pathao-create.json', dir), 'utf8') +
    readFileSync(new URL('hsn-create.json', dir), 'utf8')
  assert.match(ids, /FAKE-PND-0001/)
  assert.match(ids, /FAKE001/)
  assert.match(ids, /HSFAKE0001/)
})

test('it listens on 127.0.0.1 only, keeps every request, and forgets them on DELETE', async () => {
  const fake = await startFakeCourier({ port: 0 })
  try {
    assert.equal(fake.address, '127.0.0.1')
    const base = `http://127.0.0.1:${fake.port}`
    const rate = await fetch(`${base}/api/method/logi360.api.get_delivery_rate`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'token secret:secret' }, body: JSON.stringify({ destination_branch: 'FAKE VALLEY HUB' }) })
    assert.equal(rate.status, 200)
    assert.equal((await rate.json()).message.data.delivery_amount, 135)
    assert.equal((await fetch(`${base}/api/method/logi360.api.business_address`)).status, 404)
    const seen = await (await fetch(`${base}/_requests`)).json()
    assert.deepEqual(seen.map(r => [r.method, r.path]), [['POST', '/api/method/logi360.api.get_delivery_rate'], ['GET', '/api/method/logi360.api.business_address']])
    assert.deepEqual(seen[0].body, { destination_branch: 'FAKE VALLEY HUB' })
    // Credentials are never kept.
    assert.doesNotMatch(JSON.stringify(seen), /secret/)
    assert.equal((await fetch(`${base}/_requests`, { method: 'DELETE' })).status, 200)
    assert.deepEqual(await (await fetch(`${base}/_requests`)).json(), [])
  } finally {
    await fake.close()
  }
})
