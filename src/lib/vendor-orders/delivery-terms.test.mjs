import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTerms, sameArea, delivers, noDeliveryLine, deliversLine, packageDelivery } from './delivery-terms.ts'

const terms = (over = {}) => ({ deliveryLocal: 100, deliveryElsewhere: 200, freeDeliveryOver: null, deliversTo: 'NEPAL', excluded: [], ...over })
const to = district => ({ district })

test('a valley-only shop refuses Kaski', () => {
  const t = terms({ deliversTo: 'LOCAL', deliveryElsewhere: null })
  assert.equal(delivers(t, 'Lalitpur', to('Kaski')), false)
  assert.equal(delivers(t, 'Lalitpur', to('Kathmandu')), true)
  assert.deepEqual(packageDelivery(t, 'Lalitpur', to('Kaski'), 1000), { refused: true })
})

test('a shop that excludes Humla refuses Humla and serves Jumla', () => {
  const t = terms({ excluded: ['Humla'] })
  assert.equal(delivers(t, 'Kathmandu', to('Humla')), false)
  assert.equal(delivers(t, 'Kathmandu', to(' humla ')), false)
  assert.equal(delivers(t, 'Kathmandu', to('Jumla')), true)
  assert.deepEqual(packageDelivery(t, 'Kathmandu', to('Humla'), 10), { refused: true })
})

test('a local-only shop needs no elsewhere charge, an all-Nepal shop does', () => {
  const local = parseTerms({ deliveryLocal: 80, deliversTo: 'LOCAL' }, 500)
  assert.deepEqual(local, { terms: { deliveryLocal: 80, deliveryElsewhere: null, freeDeliveryOver: null, deliversTo: 'LOCAL', excluded: [] } })
  // An elsewhere charge given for a local-only shop is ignored.
  assert.equal(parseTerms({ deliveryLocal: 80, deliveryElsewhere: 9999, deliversTo: 'LOCAL' }, 500).terms.deliveryElsewhere, null)
  assert.ok('error' in parseTerms({ deliveryLocal: 80, deliversTo: 'NEPAL' }, 500))
  assert.ok('error' in parseTerms({ deliveryLocal: 80, deliveryElsewhere: '', deliversTo: 'NEPAL' }, 500))
  const nepal = parseTerms({ deliveryLocal: '80', deliveryElsewhere: '150', freeDeliveryOver: '3000', deliversTo: 'NEPAL', excluded: ['Kaski', ' kaski ', 'Jumla'] }, 500, ['Kaski', 'Jumla', 'Lalitpur'])
  assert.deepEqual(nepal, { terms: { deliveryLocal: 80, deliveryElsewhere: 150, freeDeliveryOver: 3000, deliversTo: 'NEPAL', excluded: ['Kaski', 'Jumla'] } })
  assert.ok('error' in parseTerms({ deliveryLocal: 80, deliveryElsewhere: 150, deliversTo: 'NEPAL', excluded: ['Atlantis'] }, 500, ['Kaski']))
  assert.ok('error' in parseTerms({ deliveryLocal: 80, deliveryElsewhere: 150, deliversTo: 'NEPAL', excluded: Array.from({ length: 78 }, (_, i) => `D${i}`) }, 500))
  assert.ok('error' in parseTerms({ deliveryLocal: 80, deliveryElsewhere: 150, deliversTo: 'ASIA' }, 500))
  assert.ok('error' in parseTerms({ deliveryLocal: 80, deliveryElsewhere: 150, deliversTo: 'NEPAL', freeDeliveryOver: 0 }, 500))
  assert.ok('error' in parseTerms(null, 500))
})

test('the Sold by line says where the shop delivers', () => {
  assert.equal(deliversLine(terms(), 'Kaski'), 'Delivers across Nepal')
  assert.equal(deliversLine(terms({ excluded: ['Humla', 'Dolpa'] }), 'Kaski'), 'Delivers across Nepal, except Humla, Dolpa')
  assert.equal(deliversLine(terms({ deliversTo: 'LOCAL', deliveryElsewhere: null }), 'Kaski'), 'Delivers in Kaski only')
  // A valley shop's own area is the whole valley.
  assert.equal(deliversLine(terms({ deliversTo: 'LOCAL', deliveryElsewhere: null }), 'Lalitpur'), 'Delivers in the Kathmandu valley only')
})

test('Lalitpur to Bhaktapur is the same area', () => {
  assert.equal(sameArea('Lalitpur', to('Bhaktapur')), true)
  assert.equal(sameArea(' kathmandu', to('LALITPUR ')), true)
})

test('Kaski to Kaski is the same area and Kaski to Kathmandu is not', () => {
  assert.equal(sameArea('Kaski', to('kaski')), true)
  assert.equal(sameArea('Kaski', to('Kathmandu')), false)
  assert.equal(sameArea('', to('')), false)
})

test('with no district the city decides', () => {
  assert.equal(sameArea('Kaski', { district: null, city: 'Kaski' }), true)
  assert.equal(sameArea('Kaski', { district: '  ', city: 'Kathmandu' }), false)
  assert.equal(sameArea('Lalitpur', { city: 'Kathmandu' }), true)
  // A district given wins over the city.
  assert.equal(sameArea('Kaski', { district: 'Kathmandu', city: 'Kaski' }), false)
  assert.equal(delivers(terms({ excluded: ['Jumla'] }), 'Kaski', { city: 'Jumla' }), false)
})

test('the local charge inside the area, the other outside', () => {
  assert.deepEqual(packageDelivery(terms(), 'Kaski', to('Kaski'), 500), { refused: false, charge: 100, band: 'local', free: false })
  assert.deepEqual(packageDelivery(terms(), 'Kaski', to('Lalitpur'), 500), { refused: false, charge: 200, band: 'elsewhere', free: false })
  assert.deepEqual(packageDelivery(terms(), 'Kathmandu', to('Bhaktapur'), 500), { refused: false, charge: 100, band: 'local', free: false })
})

test('at the free-over amount delivery is free, one rupee under it is not', () => {
  const t = terms({ freeDeliveryOver: 2000 })
  assert.deepEqual(packageDelivery(t, 'Kaski', to('Lalitpur'), 2000), { refused: false, charge: 0, band: 'elsewhere', free: true })
  assert.deepEqual(packageDelivery(t, 'Kaski', to('Lalitpur'), 1999), { refused: false, charge: 200, band: 'elsewhere', free: false })
})

test('a charge above the maximum, a negative one and 12.5 are refused', () => {
  const ok = { deliveryLocal: 500, deliveryElsewhere: 0, deliversTo: 'NEPAL' }
  assert.ok('terms' in parseTerms(ok, 500))
  for (const bad of [501, -1, 12.5, '12.5', 'abc', '', null, '1e2', NaN]) {
    assert.ok('error' in parseTerms({ ...ok, deliveryLocal: bad }, 500), `local ${String(bad)}`)
    assert.ok('error' in parseTerms({ ...ok, deliveryElsewhere: bad }, 500), `elsewhere ${String(bad)}`)
  }
  assert.ok('error' in parseTerms({ ...ok, freeDeliveryOver: 12.5 }, 500))
  // The free-over amount is not capped by the delivery maximum.
  assert.equal(parseTerms({ ...ok, freeDeliveryOver: 5000 }, 500).terms.freeDeliveryOver, 5000)
})

test('the no-delivery sentence names the shop and the place', () => {
  assert.equal(noDeliveryLine('SEED Kitchen Corner', 'Lalitpur'), 'SEED Kitchen Corner does not deliver to Lalitpur. Remove its items to check out the rest.')
})
