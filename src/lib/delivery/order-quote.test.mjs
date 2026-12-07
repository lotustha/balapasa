import { test } from 'node:test'
import assert from 'node:assert/strict'
import { signQuote, verifyQuote, hashItems } from './quote-token.ts'
import { QUOTE_EXPRESS_ID } from './quote.ts'
import { hasQuoteToken, orderLinesForHash, orderCity, readOrderQuote, ORDER_EXPRESS_ID, REQUOTE_ERROR } from './order-quote.ts'

const SECRET = 'FAKE-test-secret-not-real'
const NOW = 1_800_000_000_000

const dest = { text: 'FAKE tole, Kathmandu', district: 'Kathmandu', municipality: 'Kathmandu', inValley: true, pnd: { branch: 'FAKE branch' }, hsn: { cityId: 9001, cityName: 'FAKE-KALANKI' } }
// The cart as /api/shipping/quote is sent it, and the same cart as /api/orders is sent it.
const quoteLines = [{ productId: 'prod-FAKE-1', quantity: 2 }, { productId: 'prod-FAKE-2', variantId: 'var-FAKE-1', quantity: 1 }]
const orderLines = [
  { id: 'prod-FAKE-2', variantId: 'var-FAKE-1', quantity: 1, price: 300 },
  { id: 'prod-FAKE-1', variantId: '', quantity: '2', price: 150, salePrice: null },
]

const token = (over = {}) => signQuote({
  provider: 'HELLOSERVICE', optionId: 'HELLOSERVICE:door', name: 'Hello Service', charge: 75, finalCharge: 55,
  dest, itemsHash: hashItems(quoteLines), ...over,
}, SECRET, NOW)

const deps = (expressOpen = true, now = NOW) => ({
  verify: t => verifyQuote(t, SECRET, now),
  hashItems,
  expressOpen: () => expressOpen,
})

test('hasQuoteToken: absent, null and empty mean an old client; anything else is a token to check', () => {
  assert.equal(hasQuoteToken({}), false)
  assert.equal(hasQuoteToken({ quoteToken: null }), false)
  assert.equal(hasQuoteToken({ quoteToken: '' }), false)
  assert.equal(hasQuoteToken({ quoteToken: 'x.y' }), true)
  assert.equal(hasQuoteToken({ quoteToken: 123 }), true)
})

test('orderLinesForHash: an order body hashes like the quote request for the same cart', () => {
  assert.equal(hashItems(orderLinesForHash(orderLines)), hashItems(quoteLines))
  assert.deepEqual(orderLinesForHash(orderLines), [
    { productId: 'prod-FAKE-2', variantId: 'var-FAKE-1', quantity: 1 },
    { productId: 'prod-FAKE-1', variantId: null, quantity: 2 },
  ])
})

test('orderLinesForHash: a body without an item list hashes as an empty cart, never throws', () => {
  assert.deepEqual(orderLinesForHash(undefined), [])
  assert.deepEqual(orderLinesForHash('x'), [])
  assert.deepEqual(orderLinesForHash([null]), [{ productId: '', variantId: null, quantity: NaN }])
})

test('orderCity: municipality, else the Hello Service city, else the Pick & Drop branch, else the district, else empty', () => {
  assert.equal(orderCity({ text: 'x', inValley: false, district: 'Kaski' }), 'Kaski')
  assert.equal(orderCity(dest), 'Kathmandu')
  assert.equal(orderCity({ ...dest, municipality: undefined }), 'FAKE-KALANKI')
  assert.equal(orderCity({ text: 'x', inValley: false, pnd: { branch: 'FAKE branch' } }), 'FAKE branch')
  assert.equal(orderCity({ text: 'x', inValley: false }), '')
})

test('readOrderQuote: a valid token for the same cart gives its payload, the city and no Express', () => {
  const r = readOrderQuote(token(), orderLines, deps())
  assert.equal(r.ok, true)
  assert.equal(r.express, false)
  assert.equal(r.city, 'Kathmandu')
  assert.equal(r.payload.provider, 'HELLOSERVICE')
  assert.equal(r.payload.name, 'Hello Service')
  assert.equal(r.payload.charge, 75)
  assert.equal(r.payload.finalCharge, 55)
  assert.deepEqual(r.payload.dest, dest)
})

test('readOrderQuote: a changed character, a token from another key and an expired token are refused', () => {
  const t = token()
  const flipped = t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A')
  assert.deepEqual(readOrderQuote(flipped, orderLines, deps()), { ok: false })
  assert.deepEqual(readOrderQuote(signQuote({ ...JSON.parse(Buffer.from(t.split('.')[0], 'base64url').toString()) }, 'FAKE-other-key', NOW), orderLines, deps()), { ok: false })
  assert.deepEqual(readOrderQuote(t, orderLines, deps(true, NOW + 31 * 60 * 1000)), { ok: false })
  assert.deepEqual(readOrderQuote(123, orderLines, deps()), { ok: false })
})

test('readOrderQuote: the token used with an extra item, a changed quantity or a changed variant is refused', () => {
  assert.deepEqual(readOrderQuote(token(), [...orderLines, { id: 'prod-FAKE-3', quantity: 1 }], deps()), { ok: false })
  assert.deepEqual(readOrderQuote(token(), [orderLines[0], { ...orderLines[1], quantity: 3 }], deps()), { ok: false })
  assert.deepEqual(readOrderQuote(token(), [{ ...orderLines[0], variantId: 'var-FAKE-2' }, orderLines[1]], deps()), { ok: false })
  assert.deepEqual(readOrderQuote(token(), [orderLines[0]], deps()), { ok: false })
})

test('readOrderQuote: an Express token is Express while same-day is still open, and refused once it has closed', () => {
  const t = token({ provider: 'PICKNDROP', optionId: ORDER_EXPRESS_ID, name: 'Pick & Drop — Express (Same-day)', charge: 150, finalCharge: 150 })
  const open = readOrderQuote(t, orderLines, deps(true))
  assert.equal(open.ok, true)
  assert.equal(open.express, true)
  assert.deepEqual(readOrderQuote(t, orderLines, deps(false)), { ok: false })
})

test('readOrderQuote: the same-day check is asked only for an Express token', () => {
  let asked = 0
  const r = readOrderQuote(token(), orderLines, { ...deps(), expressOpen: () => { asked++; return false } })
  assert.equal(r.ok, true)
  assert.equal(asked, 0)
})

test('the Express id matches the one the quote signs, and the refusal text is the brief\'s', () => {
  assert.equal(ORDER_EXPRESS_ID, QUOTE_EXPRESS_ID)
  assert.equal(REQUOTE_ERROR, 'Delivery price expired, please choose delivery again')
})
