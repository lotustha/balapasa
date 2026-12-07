/**
 * A stand-in for Pick & Drop, Pathao and Hello Service on this machine, so that nothing a test or a
 * local run does reaches a real courier. It answers from invented fixtures
 * (scripts/vendor/fixtures/courier/) in each courier's documented shape, with ids that start FAKE,
 * and keeps every request it receives.
 *
 *   node scripts/vendor/fake-courier.mjs [--port 4599]
 *
 *   GET    /_requests   every request so far: [{ method, path, body }] (headers, and with them the
 *                      platform's courier keys, are never kept)
 *   DELETE /_requests   forget them
 *   POST   /_hsn-status { "<tracking id>": "<status>" }   Hello Service's bulk-status answers that
 *                      status for that id from now on (a run walks a parcel through its statuses)
 *   DELETE /_hsn-status back to the fixture's statuses
 *   POST   /_pnd-status { "<order id>": "<status>" }   Pick & Drop's get_order_details answers that
 *                      dashboard word (data.status, and a last data.status_logs[] entry) for that id
 *   DELETE /_pnd-status back to the fixture's "Open"
 *   POST   /_pnd-fail   Pick & Drop's get_delivery_rate answers 500 from now on (Pick & Drop is
 *                      down; its branch list still answers)
 *   DELETE /_pnd-fail   back to the fixture's rate
 *
 * get_order_details answers in the shape of docs/reference/pickndrop-api/get-order-details-*.md:
 * "Open" for any id, and for FAKE-PND-0002 a full record walked to "Delivered".
 *
 * Pick & Drop's pickup_notification (POST /api/v2/method/...) answers success, except for the
 * vendor_address "FAKE-BAD-ADDRESS", which answers 400 with message.status "error".
 *
 * It listens on 127.0.0.1 only. For now it answers what the house path calls: Pick & Drop's branch
 * list, rate, create, cancel and order details; Pathao's token, estimate, create, cancel and parcel;
 * Hello Service's ten calls under /api/service/v1 (cities in two pages, FAKE-KALANKI 9001 then
 * FAKE-POKHARA 9002; shops answers 404 "Contact Hello Service Support" when the request carries
 * the header X-FAKE-NOSHOP: 1; the label is HTML). Anything else answers 404 (Pick & Drop's business
 * address too, so a logistics settings save that looks it up writes nothing back). Run it only on a
 * developer machine (local-only.mjs).
 */
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROUTES = [
  ['GET', /^\/api\/method\/logi360\.api\.get_branches$/, 'pnd-branches'],
  ['POST', /^\/api\/method\/logi360\.api\.get_delivery_rate$/, 'pnd-rate'],
  ['GET', /^\/api\/method\/logi360\.api\.get_delivery_rate$/, 'pnd-rate'],
  ['POST', /^\/api\/method\/logi360\.api\.create_order$/, 'pnd-create'],
  ['PUT', /^\/api\/method\/logi360\.api\.cancel_order$/, 'pnd-cancel'],
  ['GET', /^\/api\/method\/logi360\.api\.get_order_details$/, 'pnd-order-details'],
  ['POST', /^\/api\/v2\/method\/logi360\.api\.pickup_notification$/, 'pnd-pickup-notification'],
  ['POST', /^\/api\/v1\/auth\/generate-access-token$/, 'pathao-token'],
  ['POST', /^\/api\/v1\/ondemand\/parcels\/estimation$/, 'pathao-estimate'],
  ['POST', /^\/api\/v1\/ondemand\/parcels$/, 'pathao-create'],
  ['POST', /^\/api\/v1\/ondemand\/parcels\/[^/]+\/cancel$/, 'pathao-cancel'],
  ['GET', /^\/api\/v1\/ondemand\/parcels\/[^/]+$/, 'pathao-parcel'],
  ['GET', /^\/api\/service\/v1\/parcel-types$/, 'hsn-parcel-types'],
  ['GET', /^\/api\/service\/v1\/statuses$/, 'hsn-statuses'],
  ['GET', /^\/api\/service\/v1\/cities$/, 'hsn-cities'],
  ['GET', /^\/api\/service\/v1\/shops$/, 'hsn-shops'],
  ['POST', /^\/api\/service\/v1\/parcel\/store$/, 'hsn-create'],
  ['POST', /^\/api\/service\/v1\/parcel\/bulk-status$/, 'hsn-bulk-status'],
  ['GET', /^\/api\/service\/v1\/parcel\/comments$/, 'hsn-comments'],
  ['POST', /^\/api\/service\/v1\/parcel\/comment$/, 'hsn-empty'],
  ['POST', /^\/api\/service\/v1\/parcel\/webhook\/setup$/, 'hsn-empty'],
  ['GET', /^\/api\/service\/v1\/parcel\/get-label\/[^/]+$/, 'hsn-label'],
]

/** Fixtures that answer with another status than 200. */
const STATUS = { 'hsn-noshop': 404 }

/**
 * The fixture that answers a request, or null when the fake does not know it. Pure. Headers
 * (lower-case names, as node gives them) only pick a variant; they are never kept.
 */
export function fixtureFor(method, path, headers = {}) {
  const [pathname, query = ''] = String(path).split('?')
  const hit = ROUTES.find(([m, re]) => m === method && re.test(pathname))
  if (!hit) return null
  const name = hit[2]
  if (name === 'hsn-cities') return Number(new URLSearchParams(query).get('page')) > 1 ? 'hsn-cities-2' : 'hsn-cities-1'
  if (name === 'hsn-shops' && headers['x-fake-noshop'] === '1') return 'hsn-noshop'
  if (name === 'pnd-order-details' && new URLSearchParams(query).get('order_id') === 'FAKE-PND-0002') return 'pnd-order-details-delivered'
  return name
}

const FIXTURES = new URL('./fixtures/courier/', import.meta.url)
const fixture = name => readFileSync(new URL(`${name}.json`, FIXTURES), 'utf8')

const parse = text => {
  if (text === '') return null
  try { return JSON.parse(text) } catch { return text }
}

/** Starts the fake on 127.0.0.1. Resolves to { port, address, close }. */
export function startFakeCourier({ port = 4599 } = {}) {
  const requests = []
  const hsnStatus = {}   // tracking id -> the status bulk-status answers instead of the fixture's
  const pndStatus = {}   // Pick & Drop order id -> the status get_order_details answers instead
  let pndRateDown = false   // set through /_pnd-fail: Pick & Drop's rate call answers 500
  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      const send = (status, body, type = 'application/json') => {
        res.writeHead(status, { 'content-type': type })
        res.end(body)
      }
      const path = req.url ?? '/'
      if (path === '/_requests' && req.method === 'GET') return send(200, JSON.stringify(requests))
      if (path === '/_requests' && req.method === 'DELETE') { requests.length = 0; return send(200, '{"ok":true}') }
      if (path === '/_hsn-status' && req.method === 'DELETE') { for (const k of Object.keys(hsnStatus)) delete hsnStatus[k]; return send(200, '{"ok":true}') }
      if (path === '/_hsn-status' && req.method === 'POST') {
        const set = parse(Buffer.concat(chunks).toString('utf8'))
        const ok = set && typeof set === 'object' && !Array.isArray(set) && Object.values(set).every(v => typeof v === 'string' && v)
        if (!ok) return send(400, JSON.stringify({ error: 'send { "<tracking id>": "<status>" }' }))
        Object.assign(hsnStatus, set)
        return send(200, '{"ok":true}')
      }
      if (path === '/_pnd-status' && req.method === 'DELETE') { for (const k of Object.keys(pndStatus)) delete pndStatus[k]; return send(200, '{"ok":true}') }
      if (path === '/_pnd-status' && req.method === 'POST') {
        const set = parse(Buffer.concat(chunks).toString('utf8'))
        const ok = set && typeof set === 'object' && !Array.isArray(set) && Object.values(set).every(v => typeof v === 'string' && v)
        if (!ok) return send(400, JSON.stringify({ error: 'send { "<order id>": "<status>" }' }))
        Object.assign(pndStatus, set)
        return send(200, '{"ok":true}')
      }
      if (path === '/_pnd-fail' && req.method === 'POST') { pndRateDown = true; return send(200, '{"ok":true}') }
      if (path === '/_pnd-fail' && req.method === 'DELETE') { pndRateDown = false; return send(200, '{"ok":true}') }
      const body = parse(Buffer.concat(chunks).toString('utf8'))
      requests.push({ method: req.method, path, body })
      const name = fixtureFor(req.method, path, req.headers)
      if (!name) return send(404, JSON.stringify({ error: 'not in the fake courier' }))
      if (name === 'pnd-rate' && pndRateDown) return send(500, JSON.stringify({ exc_type: 'FakeServerError', message: 'Fake Pick & Drop is down' }))
      // Hello Service's label is an HTML page; its fixture keeps the page in "html".
      // A pickup notice for the address "FAKE-BAD-ADDRESS" is refused with a 400, in the documented shape.
      if (name === 'pnd-pickup-notification' && body?.vendor_address === 'FAKE-BAD-ADDRESS') {
        return send(400, JSON.stringify({ message: { status: 'error', error_code: 'FAKE_BAD_ADDRESS', message: 'Vendor address not found' } }))
      }
      if (name === 'hsn-label') return send(200, JSON.parse(fixture(name)).html, 'text/html; charset=utf-8')
      if (name === 'hsn-bulk-status' && Object.keys(hsnStatus).length) {
        const answer = JSON.parse(fixture(name))
        for (const p of answer.data.parcels) if (hsnStatus[p.tracking_id]) p.status = hsnStatus[p.tracking_id]
        return send(200, JSON.stringify(answer))
      }
      if (name === 'pnd-order-details') {
        const id = new URLSearchParams(path.split('?')[1] ?? '').get('order_id')
        if (id && pndStatus[id]) {
          const answer = JSON.parse(fixture(name))
          const d = answer.message.data[0]
          d.order_name = id
          d.status = pndStatus[id]
          d.status_logs.push({ timestamp: '2026-01-02 09:00:00.000000', status: pndStatus[id], log: 'Fake log' })
          return send(200, JSON.stringify(answer))
        }
      }
      send(STATUS[name] ?? 200, fixture(name))
    })
  })
  return new Promise((ok, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', () => {
      const a = server.address()
      ok({ port: a.port, address: a.address, close: () => new Promise(done => server.close(() => done())) })
    })
  })
}

const sameFile = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase()
if (process.argv[1] && sameFile(fileURLToPath(import.meta.url), process.argv[1])) {
  const { config } = await import('dotenv')
  const { assertLocalOnly } = await import('./local-only.mjs')
  config({ path: '.env.local', quiet: true })
  assertLocalOnly('the fake courier')
  const i = process.argv.indexOf('--port')
  const port = i > 0 ? Number(process.argv[i + 1]) : 4599
  const fake = await startFakeCourier({ port }).catch(err => { console.error(`the fake courier could not start: ${err.message}`); process.exit(1) })
  console.log(`fake courier on http://127.0.0.1:${fake.port}`)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(signal, () => fake.close().then(() => process.exit(0)))
}
