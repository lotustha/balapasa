// The Hello Service client against the fake courier (never the real API).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { startFakeCourier } from '../../scripts/vendor/fake-courier.mjs'
import {
  hsnGetCities, hsnGetShops, hsnGetParcelTypes, hsnCreateParcel, hsnBulkStatus, hsnGetComments,
  hsnAddComment, hsnSetWebhook, hsnFetchLabelHtml,
} from './helloservice.ts'

let fake
let cfg
before(async () => {
  fake = await startFakeCourier({ port: 0 })
  cfg = { baseUrl: `http://127.0.0.1:${fake.port}/`, apiKey: 'FAKE-KEY', apiSecret: 'FAKE-SECRET' }
})
after(() => fake.close())

const seen = async () => (await fetch(`http://127.0.0.1:${fake.port}/_requests`)).json()
const forget = () => fetch(`http://127.0.0.1:${fake.port}/_requests`, { method: 'DELETE' })

test('cities: one page at a time, hasMore until the last page', async () => {
  await forget()
  const all = []
  let page = 1
  for (;;) {
    const r = await hsnGetCities(cfg, page)
    all.push(...r.cities)
    if (!r.hasMore) break
    page += 1
  }
  assert.deepEqual(all.map(c => [c.id, c.name]), [[9001, 'FAKE-KALANKI'], [9002, 'FAKE-POKHARA']])
  assert.equal(typeof all[0].nearbyLocations, 'string')
  const paths = (await seen()).map(r => r.path)
  assert.equal(paths.length, 2)
  assert.match(paths[0], /^\/api\/service\/v1\/cities\?.*page=1/)
  assert.match(paths[0], /per_page=100/)
  assert.match(paths[1], /page=2/)
})

test('parcel types: the list wrapped in an extra array is unwrapped', async () => {
  const types = await hsnGetParcelTypes(cfg)
  assert.ok(types.length >= 2)
  assert.deepEqual(types[0], { id: 1, name: 'FAKE Clothing' })
})

test('shops: the list, and a 404 becomes a thrown "HSN shops 404: Contact Hello Service Support"', async () => {
  assert.deepEqual(await hsnGetShops(cfg), [{ id: 9279, name: 'FAKE Pickup Point' }])
  const realFetch = globalThis.fetch
  globalThis.fetch = (url, init = {}) => realFetch(url, { ...init, headers: { ...init.headers, 'X-FAKE-NOSHOP': '1' } })
  try {
    await assert.rejects(hsnGetShops(cfg), { message: 'HSN shops 404: Contact Hello Service Support' })
  } finally {
    globalThis.fetch = realFetch
  }
})

test('create parcel: posts the body with both keys as headers, returns the tracking id, charge and status', async () => {
  await forget()
  const body = { city_id: 9001, customer_name: 'FAKE Customer', external_order_id: 'FAKE-ORDER-0001' }
  const r = await hsnCreateParcel(cfg, body)
  assert.deepEqual(r, { trackingId: 'HSFAKE0001', deliveryCharge: 120, status: 'pending' })
  const [req] = await seen()
  assert.equal(req.method, 'POST')
  assert.equal(req.path, '/api/service/v1/parcel/store')
  assert.deepEqual(req.body, body)
})

test('bulk status: one entry per id asked, null for a parcel they do not know; no call for no ids', async () => {
  await forget()
  assert.deepEqual(await hsnBulkStatus(cfg, ['HSFAKE0001', 'HSFAKE9999', 'HSFAKE0404']), {
    HSFAKE0001: 'picked_up', HSFAKE9999: null, HSFAKE0404: null,
  })
  assert.deepEqual((await seen())[0].body, { tracking_ids: ['HSFAKE0001', 'HSFAKE9999', 'HSFAKE0404'] })
  await forget()
  assert.deepEqual(await hsnBulkStatus(cfg, []), {})
  assert.deepEqual(await seen(), [])
})

test('comments, add comment, webhook setup and label', async () => {
  await forget()
  const comments = await hsnGetComments(cfg, 'HSFAKE0001')
  assert.deepEqual(comments[0], { remarks: 'FAKE staff remark', createdAt: '2026-08-20T10:15:00.000Z' })
  await hsnAddComment(cfg, 'HSFAKE0001', 'Merchant requests cancellation')
  await hsnSetWebhook(cfg, 'http://127.0.0.1:3210/api/webhooks/helloservice/fake')
  await hsnSetWebhook(cfg, null)
  const html = await hsnFetchLabelHtml(cfg, 'HSFAKE0001')
  assert.match(html, /<html/)
  assert.match(html, /HSFAKE0001/)
  const reqs = await seen()
  assert.deepEqual(reqs.map(r => [r.method, r.path]), [
    ['GET', '/api/service/v1/parcel/comments?tracking_id=HSFAKE0001'],
    ['POST', '/api/service/v1/parcel/comment'],
    ['POST', '/api/service/v1/parcel/webhook/setup'],
    ['POST', '/api/service/v1/parcel/webhook/setup'],
    ['GET', '/api/service/v1/parcel/get-label/HSFAKE0001'],
  ])
  assert.deepEqual(reqs[1].body, { tracking_id: 'HSFAKE0001', remarks: 'Merchant requests cancellation' })
  assert.deepEqual(reqs[2].body, { webhook: 'http://127.0.0.1:3210/api/webhooks/helloservice/fake' })
  assert.deepEqual(reqs[3].body, { webhook: null })
})

// A tiny server for answers the fake does not give: success false on 200, a 400 with details, HTML errors.
async function withServer(handler, run) {
  const server = createServer(handler)
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  try {
    return await run({ baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'FAKE-KEY', apiSecret: 'FAKE-SECRET' })
  } finally {
    await new Promise(ok => server.close(ok))
  }
}

test('errors: success false on a 200, the detail of a 400, and a body that is not JSON', async () => {
  await withServer((req, res) => {
    if (req.url.includes('parcel-types')) {
      assert.equal(req.headers['x-api-key'], 'FAKE-KEY')
      assert.equal(req.headers['x-api-secret'], 'FAKE-SECRET')
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ success: false, message: 'Something odd' }))
    }
    if (req.url.includes('parcel/store')) {
      res.writeHead(400, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ success: false, message: 'Error', data: { api: 'Api Key or Api Secret is missing' } }))
    }
    res.writeHead(502, { 'content-type': 'text/html' })
    res.end('<html>Bad gateway</html>')
  }, async c => {
    await assert.rejects(hsnGetParcelTypes(c), { message: 'HSN parcelTypes 200: Something odd' })
    await assert.rejects(hsnCreateParcel(c, {}), { message: 'HSN createParcel 400: Error: Api Key or Api Secret is missing' })
    await assert.rejects(hsnGetCities(c, 1), /^Error: HSN cities 502: /)
    await assert.rejects(hsnFetchLabelHtml(c, 'HSFAKE0001'), /^Error: HSN label 502: /)
  })
})
