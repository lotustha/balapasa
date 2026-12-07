// What each partner's requestPickup does, against the fake courier (never a real partner server).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeCourier } from '../../../scripts/vendor/fake-courier.mjs'
import { hsnAddComment } from '../helloservice.ts'
import { postPickupNotification } from './pnd-pickup-client.ts'
import { hsnPickupNote, pndPickup, pathaoPickup, HSN_PICKUP_NOTE_CAP } from './pickup-partners.ts'

let fake
let cfg
before(async () => {
  fake = await startFakeCourier({ port: 0 })
  cfg = { baseUrl: `http://127.0.0.1:${fake.port}`, apiKey: 'FAKE-KEY', apiSecret: 'FAKE-SECRET' }
})
after(() => fake.close())

const seen = async () => (await fetch(`${cfg.baseUrl}/_requests`)).json()
const forget = () => fetch(`${cfg.baseUrl}/_requests`, { method: 'DELETE' })
const ids = n => Array.from({ length: n }, (_, i) => `HSFAKE${String(i + 1).padStart(4, '0')}`)

test('Pick & Drop: the pickup notification is sent for the account address', async () => {
  await forget()
  const r = await pndPickup(cfg, 'FAKE Kupantool, Lalitpur', postPickupNotification)
  assert.deepEqual(r, { ok: true, message: 'Pickup notification created successfully.', automatic: false })
  const sent = await seen()
  assert.deepEqual(sent.map(x => [x.method, x.path, x.body]), [
    ['POST', '/api/v2/method/logi360.api.pickup_notification', { vendor_address: 'FAKE Kupantool, Lalitpur' }],
  ])
  assert.doesNotMatch(JSON.stringify(sent), /FAKE-SECRET/)
})

test('Pick & Drop: a refusal comes back as ok:false with its message, not a throw', async () => {
  await forget()
  const r = await pndPickup(cfg, 'FAKE-BAD-ADDRESS', postPickupNotification)
  assert.deepEqual(r, { ok: false, message: 'PnD pickup 400: Vendor address not found', automatic: false })
})

test('Pick & Drop: no address means no call', async () => {
  await forget()
  const r = await pndPickup(cfg, null, postPickupNotification)
  assert.equal(r.ok, false)
  assert.match(r.message, /no pickup address/)
  assert.deepEqual(await seen(), [])
})

test('Hello Service: a "Ready for pickup" comment on each waiting parcel', async () => {
  await forget()
  const r = await hsnPickupNote(cfg, ids(3), hsnAddComment)
  assert.deepEqual(r, { ok: true, automatic: true, message: 'Hello Service collects booked parcels on its own. A note was added to 3 parcels.' })
  const sent = await seen()
  assert.deepEqual(sent.map(x => [x.method, x.path, x.body]), ids(3).map(id => (
    ['POST', '/api/service/v1/parcel/comment', { tracking_id: id, remarks: 'Ready for pickup' }]
  )))
})

test('Hello Service: at most 20 comments, the rest counted in the message', async () => {
  await forget()
  assert.equal(HSN_PICKUP_NOTE_CAP, 20)
  const r = await hsnPickupNote(cfg, ids(23), hsnAddComment)
  assert.equal(r.ok, true)
  assert.equal(r.automatic, true)
  assert.equal(r.message, 'Hello Service collects booked parcels on its own. A note was added to 20 parcels. 3 more got no note (at most 20 at a time).')
  const sent = await seen()
  assert.equal(sent.length, 20)
  assert.deepEqual(sent.map(x => x.body.tracking_id), ids(20))
})

test('Hello Service: one parcel reads in the singular', async () => {
  await forget()
  const r = await hsnPickupNote(cfg, ids(1), hsnAddComment)
  assert.equal(r.message, 'Hello Service collects booked parcels on its own. A note was added to 1 parcel.')
})

test('Hello Service: a failed comment is counted and named, and all failing is not ok', async () => {
  const failing = async (_cfg, id) => { if (id !== 'HSFAKE0002') throw new Error('HSN addComment 500: failed') }
  const some = await hsnPickupNote(cfg, ids(3), failing)
  assert.equal(some.ok, true)
  assert.equal(some.message, 'Hello Service collects booked parcels on its own. A note was added to 1 parcel. 2 could not be noted: HSN addComment 500: failed')
  const none = await hsnPickupNote(cfg, ids(1), async () => { throw new Error('HSN addComment 500: failed') })
  assert.equal(none.ok, false)
  assert.equal(none.automatic, true)
  assert.equal(none.message, 'Hello Service collects booked parcels on its own. A note was added to 0 parcels. 1 could not be noted: HSN addComment 500: failed')
})

test('Pathao: nothing is sent', async () => {
  await forget()
  assert.deepEqual(pathaoPickup(), { ok: true, automatic: true, message: 'Pathao sends a rider when you book.' })
  assert.deepEqual(await seen(), [])
})
