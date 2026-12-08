import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  canQuote, quoteItems, quoteKey, selectorAddressText, savedAddressText, choiceAfterQuote, needsDistrictFor, MIN_ADDRESS_CHARS, QUOTE_DEBOUNCE_MS,
  cityKey, pinAddressText, pinFoundText, addressAfterPin, cityChoices, MIN_CITY_CHARS,
  pinAfterAddressEdit, pinAfterCityPick, pinInNepal, shippingLookupBucket, usablePin, pinToHandUp,
} from './quick-form.ts'
import { NEPAL_DISTRICT_NAMES } from '../../data/nepal-districts.ts'
import { normaliseNepalMobile } from './phone.ts'

// ── The city line, the pin and the city chooser (owner's additions of 2026-12-08) ──────────────

test('cityKey: the text (trimmed), the pin and the pick; nothing else', () => {
  assert.equal(cityKey({ address: ' Bafal ' }), cityKey({ address: 'Bafal' }))
  assert.notEqual(cityKey({ address: 'Bafal' }), cityKey({ address: 'Bafal', pick: 'place:Kaski' }))
  assert.notEqual(cityKey({ address: 'Bafal' }), cityKey({ address: 'Bafal', lat: 27.7, lng: 85.3 }))
  assert.equal(MIN_CITY_CHARS, 3)
})

test('pinAddressText: suburb or neighbourhood, road, city; nothing twice', () => {
  assert.equal(pinAddressText({ suburb: 'Bafal', street: 'FAKE marga', city: 'Kathmandu', district: 'Kathmandu' }), 'Bafal, FAKE marga, Kathmandu')
  assert.equal(pinAddressText({ neighbourhood: 'FAKE tole', city: 'Pokhara' }), 'FAKE tole, Pokhara')
  assert.equal(pinAddressText({ street: 'FAKE road', district: 'Kaski' }), 'FAKE road, Kaski')
  assert.equal(pinAddressText({ suburb: 'Kathmandu', city: 'kathmandu' }), 'Kathmandu')
  assert.equal(pinAddressText({ suburb: 'Dallu', street: 'FAKE marg', city: 'Kathmandu Metropolitan City', district: 'Kathmandu' }), 'Dallu, FAKE marg, Kathmandu')
  assert.equal(pinFoundText({ suburb: 'FAKE tole', city: 'Fake Rural Municipality' }), 'FAKE tole, Fake')
  assert.equal(pinAddressText({}), '')
  assert.equal(pinFoundText({ suburb: 'Bafal', street: 'FAKE marga', city: 'Kathmandu' }), 'Bafal, Kathmandu')
  assert.equal(pinFoundText({ street: 'FAKE road', district: 'Kaski' }), 'FAKE road, Kaski')
  assert.equal(pinFoundText({}), null)
})

test('addressAfterPin: a pin writes an empty field or one a pin wrote; what the customer typed is kept', () => {
  const pinText = 'Bafal, FAKE marga, Kathmandu'
  // Empty (or only spaces): the pin writes it.
  assert.equal(addressAfterPin('', null, pinText), pinText)
  assert.equal(addressAfterPin('   ', null, pinText), pinText)
  // Still what an earlier pin wrote: the new pin replaces it.
  assert.equal(addressAfterPin('FAKE tole, Lalitpur', 'FAKE tole, Lalitpur', pinText), pinText)
  assert.equal(addressAfterPin(' FAKE tole, Lalitpur ', 'FAKE tole, Lalitpur', pinText), pinText)
  // Typed by the customer, or a pin's text they went on to edit: kept.
  assert.equal(addressAfterPin('House 12, FAKE tole', null, pinText), 'House 12, FAKE tole')
  assert.equal(addressAfterPin('FAKE tole, Lalitpur, house 12', 'FAKE tole, Lalitpur', pinText), 'FAKE tole, Lalitpur, house 12')
  // The lookup found nothing: nothing is written.
  assert.equal(addressAfterPin('', null, ''), '')
  assert.equal(addressAfterPin('FAKE tole', 'FAKE tole', '  '), 'FAKE tole')
})

test('cityChoices: the candidates, then the valley, then the rest by name; filtered as typed', () => {
  const districts = ['Morang', 'Bhaktapur', 'Kaski', 'Kathmandu', 'Jhapa', 'Lalitpur']
  const candidates = [{ id: 'hsn:3', label: 'Fake Bazar, Kaski' }, { id: 'hsn:1', label: 'Kathmandu' }]
  assert.deepEqual(cityChoices(candidates, districts, '').map(c => c.id),
    ['hsn:3', 'hsn:1', 'place:Lalitpur', 'place:Bhaktapur', 'place:Jhapa', 'place:Kaski', 'place:Morang'])
  assert.deepEqual(cityChoices([], districts, '').map(c => c.label), ['Kathmandu', 'Lalitpur', 'Bhaktapur', 'Jhapa', 'Kaski', 'Morang'])
  assert.deepEqual(cityChoices(candidates, districts, ' kas ').map(c => c.label), ['Fake Bazar, Kaski', 'Kaski'])
  assert.deepEqual(cityChoices(candidates, districts, 'zzz'), [])
})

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

// ── Review fixes ────────────────────────────────────────────────────────────────────────────────

test('pinAfterAddressEdit: adding detail keeps the pin; deleting or replacing its place words removes it', () => {
  const pin = { lat: 27.71, lng: 85.29 }
  const pinText = 'Kalimati, Kathmandu'
  // A house number in front, a landmark behind, any case: every word the pin wrote is still there.
  assert.equal(pinAfterAddressEdit(pin, { by: 'typed', pinText, to: 'House 12, Kalimati, Kathmandu near the temple' }), pin)
  assert.equal(pinAfterAddressEdit(pin, { by: 'typed', pinText, to: 'kathmandu KALIMATI ward 13' }), pin)
  assert.equal(pinAfterAddressEdit(pin, { by: 'typed', pinText, to: 'Kalimati, Kathmandu ' }), pin)
  // Another place, one of the words gone, or the field cleared: the pin said where the old text was.
  assert.equal(pinAfterAddressEdit(pin, { by: 'typed', pinText, to: 'Lakeside, Pokhara' }), null)
  assert.equal(pinAfterAddressEdit(pin, { by: 'typed', pinText, to: 'House 12, Kalimati' }), null)
  assert.equal(pinAfterAddressEdit(pin, { by: 'typed', pinText, to: 'Kalimatis, Kathmandu' }), null) // whole words
  assert.equal(pinAfterAddressEdit(pin, { by: 'typed', pinText, to: '' }), null)
  // A saved address that came with its own pin: the saved text is the pin's text.
  const saved = 'Bafal chowk, Kathmandu'
  assert.equal(pinAfterAddressEdit(pin, { by: 'typed', pinText: saved, to: 'Bafal chowk, Kathmandu, opposite the pharmacy' }), pin)
  assert.equal(pinAfterAddressEdit(pin, { by: 'typed', pinText: saved, to: 'Birtamod, Jhapa' }), null)
  // A pin with no text of its own (the lookup found nothing): nothing to compare, it stays.
  assert.equal(pinAfterAddressEdit(pin, { by: 'typed', pinText: null, to: 'Kalanki' }), pin)
  assert.equal(pinAfterAddressEdit(pin, { by: 'typed', pinText: '', to: '' }), pin)
  // A suggestion is another place.
  assert.equal(pinAfterAddressEdit(pin, { by: 'suggestion' }), null)
  // The text the pin wrote does not remove the pin.
  assert.equal(pinAfterAddressEdit(pin, { by: 'pin' }), pin)
  // The dropdown form: its own coordinates when it has both, otherwise no pin at all.
  assert.deepEqual(pinAfterAddressEdit(pin, { by: 'selector', coords: { lat: 28.2, lng: 83.98 } }), { lat: 28.2, lng: 83.98 })
  assert.equal(pinAfterAddressEdit(pin, { by: 'selector', coords: { lat: 28.2 } }), null)
  assert.equal(pinAfterAddressEdit(pin, { by: 'selector', coords: { lat: null, lng: null } }), null)
  assert.equal(pinAfterAddressEdit(pin, { by: 'selector' }), null)
  // No pin stays no pin.
  assert.equal(pinAfterAddressEdit(null, { by: 'typed', pinText: 'a', to: 'a b' }), null)
  assert.equal(pinAfterAddressEdit(null, { by: 'pin' }), null)
})

test('pinAfterCityPick: choosing against the pin removes it; any other choice keeps it', () => {
  const pin = { lat: 27.71, lng: 85.29 }
  // The typed place against the pinned one: only the pinned candidate carries the coordinates.
  const conflict = [
    { id: 'hsn:1340', dest: { text: 'Lakeside, Pokhara' } },
    { id: 'hsn:1454', dest: { text: 'Lakeside, Pokhara', lat: 27.71, lng: 85.29 } },
  ]
  assert.equal(pinAfterCityPick(pin, conflict, 'hsn:1340'), null)
  assert.equal(pinAfterCityPick(pin, conflict, 'hsn:1454'), pin)
  assert.equal(pinAfterCityPick(pin, conflict, 'place:Morang'), null) // another district from the full list
  // An ordinary question (every candidate is at the pin, or there is no question): the pin stays.
  const all = conflict.map(c => ({ ...c, dest: { ...c.dest, lat: 27.71, lng: 85.29 } }))
  assert.equal(pinAfterCityPick(pin, all, 'hsn:1340'), pin)
  assert.equal(pinAfterCityPick(pin, all, 'place:Morang'), pin)
  assert.equal(pinAfterCityPick(pin, [], 'place:Morang'), pin)
  assert.equal(pinAfterCityPick(null, conflict, 'hsn:1454'), null)
})

test('pinInNepal: a box around the country; the two shipping routes share one bucket', () => {
  for (const [lat, lng] of [[27.7172, 85.324], [28.2096, 83.9856], [26.4525, 87.2718], [29.9, 80.6], [28.6, 81.6]]) assert.equal(pinInNepal(lat, lng), true)
  for (const [lat, lng] of [[0, 0], [85.324, 27.7172], [28.6139, 77.209], [22.5726, 88.3639], [39.9, 116.4], [NaN, 85], [27, Infinity]]) assert.equal(pinInNepal(lat, lng), false)
  assert.equal(shippingLookupBucket('1.2.3.4'), 'shipping-quote:1.2.3.4')
})

test('the city chooser lists all 77 districts', () => {
  const all = cityChoices([], NEPAL_DISTRICT_NAMES, '')
  assert.equal(all.length, 77)
  assert.deepEqual(all.slice(0, 3).map(c => c.label), ['Kathmandu', 'Lalitpur', 'Bhaktapur'])
  for (const name of ['Humla', 'Kavre', 'Chitwan', 'Rukum East', 'Nawalparasi East']) assert.ok(all.some(c => c.id === `place:${name}`), name)
  assert.deepEqual(cityChoices([], NEPAL_DISTRICT_NAMES, 'nawal').map(c => c.label), ['Nawalparasi (Bardaghat Susta West)', 'Nawalparasi East'])
})

test('usablePin: a pin outside Nepal is ignored and flagged, never refused', () => {
  assert.deepEqual(usablePin(27.7172, 85.324), { pin: { lat: 27.7172, lng: 85.324 }, pinIgnored: false })
  assert.deepEqual(usablePin(0, 0), { pinIgnored: true })
  assert.deepEqual(usablePin(85.324, 27.7172), { pinIgnored: true }) // the numbers swapped
  // No pin, or half of one: nothing to ignore.
  assert.deepEqual(usablePin(undefined, undefined), { pinIgnored: false })
  assert.deepEqual(usablePin(27.7, undefined), { pinIgnored: false })
  assert.deepEqual(usablePin('27.7', '85.3'), { pinIgnored: false })
})

test('pinToHandUp: a pin the server ignored is not handed up; any other pin is', () => {
  const bad = { lat: 0, lng: 0 }
  const good = { lat: 27.7172, lng: 85.324 }
  assert.equal(pinToHandUp(bad, { lat: 0, lng: 0 }), null)
  assert.equal(pinToHandUp(good, null), good)
  assert.equal(pinToHandUp(good, bad), good) // the customer moved the pin since: the new one counts
  assert.equal(pinToHandUp(null, bad), null)
  assert.equal(pinToHandUp(null, null), null)
})
