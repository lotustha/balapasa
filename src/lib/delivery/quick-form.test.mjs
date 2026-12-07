import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  canQuote, quoteItems, quoteKey, selectorAddressText, savedAddressText, choiceAfterQuote, needsDistrictFor, MIN_ADDRESS_CHARS, QUOTE_DEBOUNCE_MS,
} from './quick-form.ts'
import { normaliseNepalMobile } from './phone.ts'

test('constants match the quote endpoint and spec section 7', () => {
  assert.equal(MIN_ADDRESS_CHARS, 6)
  assert.equal(QUOTE_DEBOUNCE_MS, 600)
})

test('canQuote: a 98/97 mobile and an address of at least 6 characters (trimmed)', () => {
  const ok = (p, a) => canQuote(p, a, normaliseNepalMobile)
  assert.equal(ok('9800000001', 'Kalanki'), true)
  assert.equal(ok('+977 970-0000002', 'FAKE t'), true)
  assert.equal(ok('9600000001', 'Kalanki'), false) // 96 is refused by /api/shipping/quote
  assert.equal(ok('98000', 'Kalanki'), false)
  assert.equal(ok('9800000001', '  abcde  '), false)
})

test('quoteItems: the whole cart as the quote endpoint wants it, variant null when absent', () => {
  assert.deepEqual(quoteItems([
    { id: 'p-FAKE-1', variantId: 'v-FAKE-1', quantity: 2 },
    { id: 'p-FAKE-2', quantity: 1 },
    { id: 'p-FAKE-3', variantId: '', quantity: 3 },
  ]), [
    { productId: 'p-FAKE-1', variantId: 'v-FAKE-1', quantity: 2 },
    { productId: 'p-FAKE-2', variantId: null, quantity: 1 },
    { productId: 'p-FAKE-3', variantId: null, quantity: 3 },
  ])
})

test('quoteKey changes with phone digits, address, pin, pick and cart; not with phone formatting', () => {
  const items = [{ productId: 'p', variantId: null, quantity: 1 }]
  const base = { phone: '9800000001', address: 'Kalanki, Kathmandu', items }
  const k = quoteKey(base)
  assert.equal(quoteKey({ ...base, phone: '980-000-0001' }), k)
  assert.equal(quoteKey({ ...base, address: '  Kalanki, Kathmandu ' }), k)
  assert.notEqual(quoteKey({ ...base, address: 'Kalanki, Lalitpur' }), k)
  assert.notEqual(quoteKey({ ...base, lat: 27.7, lng: 85.3 }), k)
  assert.notEqual(quoteKey({ ...base, pick: 'hsn:1' }), k)
  assert.notEqual(quoteKey({ ...base, items: [{ productId: 'p', variantId: null, quantity: 2 }] }), k)
})

test('selectorAddressText: the old dropdown result as one line of address text', () => {
  assert.equal(selectorAddressText({
    province: 'Bagmati', district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', ward: '',
    street: 'FAKE Marg', tole: 'FAKE Tole', landmark: 'FAKE school',
  }), 'FAKE Tole, FAKE Marg, near FAKE school, Kathmandu Metropolitan City, Kathmandu, Bagmati')
  assert.equal(selectorAddressText({ province: '', district: 'Kaski', municipality: '', ward: '', street: '', tole: '' }), 'Kaski')
})

const opt = (id, provider = 'PICKNDROP') => ({ id, provider })

test('choiceAfterQuote keeps the same option when it is offered again', () => {
  assert.equal(choiceAfterQuote([opt('a'), opt('b')], 'b', false), 'b')
})

test('choiceAfterQuote otherwise takes the first (cheapest) delivery option, not store pickup', () => {
  assert.equal(choiceAfterQuote([opt('s', 'STORE_PICKUP'), opt('a')], 'gone', false), 'a')
  assert.equal(choiceAfterQuote([opt('s', 'STORE_PICKUP')], null, false), 's')
  assert.equal(choiceAfterQuote([], null, false), null)
})

test('choiceAfterQuote after a REQUOTE leaves the choice to the customer', () => {
  assert.equal(choiceAfterQuote([opt('a'), opt('b')], 'b', true), null)
})

test('choiceAfterQuote: an unresolved address chooses nothing for the customer, but keeps their own choice', () => {
  assert.equal(choiceAfterQuote([opt('fallback-courier', 'COURIER')], null, false, true), null)
  assert.equal(choiceAfterQuote([opt('fallback-courier', 'COURIER')], 'fallback-courier', false, true), 'fallback-courier')
  assert.equal(choiceAfterQuote([opt('fallback-courier', 'COURIER')], 'gone', false, true), null)
})

test('savedAddressText: an address-book row gets its city and district back; a full line is left alone', () => {
  // Address book (AddressDialog): the street line in `address`, the city apart.
  assert.equal(savedAddressText({ address: 'FAKE marga', house: '12', road: 'FAKE road', city: 'Kathmandu', municipality: null, district: null }),
    'FAKE marga, 12, FAKE road, Kathmandu')
  assert.equal(savedAddressText({ address: 'FAKE tole', city: 'Kathmandu', municipality: 'Kirtipur', district: 'Kathmandu' }), 'FAKE tole, Kirtipur, Kathmandu')
  // The old checkout saved the whole line: nothing is added twice (case and spacing ignored).
  assert.equal(savedAddressText({ address: 'FAKE Tole, Kirtipur, KATHMANDU, Bagmati', city: 'Kirtipur', municipality: 'Kirtipur', district: 'Kathmandu' }),
    'FAKE Tole, Kirtipur, KATHMANDU, Bagmati')
  assert.equal(savedAddressText({ address: '  FAKE tole ', city: '', house: ' ', road: null }), 'FAKE tole')
  assert.equal(savedAddressText({ address: '', city: 'Pokhara', district: 'Kaski' }), 'Pokhara, Kaski')
})

test('needsDistrictFor: only a cart with seller items and no resolved district', () => {
  assert.equal(needsDistrictFor(true, { district: undefined }), true)
  assert.equal(needsDistrictFor(true, null), true)
  assert.equal(needsDistrictFor(true, { district: 'Kaski' }), false)
  assert.equal(needsDistrictFor(false, null), false)
})
