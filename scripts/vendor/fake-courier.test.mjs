import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fixtureFor, startFakeCourier } from './fake-courier.mjs'

test('the fake answers what the house path calls, each from its fixture', () => {
  const cases = [
    ['GET', '/api/method/logi360.api.get_branches', 'pnd-branches'],
    ['POST', '/api/method/logi360.api.get_delivery_rate', 'pnd-rate'],
    ['POST', '/api/method/logi360.api.create_order', 'pnd-create'],
    ['PUT', '/api/method/logi360.api.cancel_order', 'pnd-cancel'],
    ['GET', '/api/method/logi360.api.get_order_details?order_id=FAKE-PND-0001', 'pnd-order-details'],
    ['POST', '/api/v1/auth/generate-access-token', 'pathao-token'],
    ['POST', '/api/v1/ondemand/parcels/estimation?lang=en', 'pathao-estimate'],
    ['POST', '/api/v1/ondemand/parcels?lang=en', 'pathao-create'],
    ['POST', '/api/v1/ondemand/parcels/fakehash0001/cancel', 'pathao-cancel'],
    ['GET', '/api/v1/ondemand/parcels/fakehash0001?user_type=user&localization=en', 'pathao-parcel'],
  ]
  for (const [method, path, name] of cases) assert.equal(fixtureFor(method, path), name, `${method} ${path}`)
})

test('anything else is not the fake\'s: the business address too, so a settings save writes nothing back', () => {
  assert.equal(fixtureFor('GET', '/api/method/logi360.api.business_address'), null)
  assert.equal(fixtureFor('DELETE', '/api/method/logi360.api.create_order'), null)
  assert.equal(fixtureFor('GET', '/'), null)
})

test('every fixture is invented: its ids say FAKE and it names no real address or phone', () => {
  const dir = new URL('./fixtures/courier/', import.meta.url)
  const files = readdirSync(dir).filter(f => f.endsWith('.json'))
  assert.equal(files.length, 10)
  for (const f of files) {
    const text = readFileSync(new URL(f, dir), 'utf8')
    JSON.parse(text)
    assert.doesNotMatch(text, /https:\/\//, f)
    assert.doesNotMatch(text, /@/, f)
    for (const phone of text.match(/\b9[78]\d{8}\b/g) ?? []) assert.equal(phone, '9800000000', f)
  }
  const ids = readFileSync(new URL('pnd-create.json', dir), 'utf8') + readFileSync(new URL('pathao-create.json', dir), 'utf8')
  assert.match(ids, /FAKE-PND-0001/)
  assert.match(ids, /FAKE001/)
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
