import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tagInValley, normHsnName, valleyNameSet } from './hsn-valley.ts'
import { HSN_CITY_DISTRICT } from '../../data/hsn-districts.ts'

const city = (id, name, nearbyLocations = null) => ({ id, name, nearbyLocations })
const names = valleyNameSet(['Kalanki', 'Lalitpur', 'Madhyapur Thimi'])

test('the districts table holds every city of the panel snapshot', () => {
  const snap = JSON.parse(readFileSync(new URL('../../../scripts/delivery/hsn-rates.snapshot.json', import.meta.url), 'utf8'))
  assert.equal(Object.keys(HSN_CITY_DISTRICT).length, 571)
  for (const c of snap.cities) assert.equal(HSN_CITY_DISTRICT[c.id], c.district, String(c.id))
})

test('a city in the snapshot is in the valley exactly when its district is Kathmandu, Lalitpur or Bhaktapur', () => {
  assert.equal(tagInValley(city(1175, 'KALANKI'), new Set(), HSN_CITY_DISTRICT), true)
  assert.equal(tagInValley(city(1420, 'SURYABINAYAK'), new Set(), HSN_CITY_DISTRICT), true)
  assert.equal(tagInValley(city(1340, 'POKHARA'), names, HSN_CITY_DISTRICT), false)
  // Dullu is priced like the valley by the panel but is in Dailekh: tagged outside.
  assert.equal(tagInValley(city(1076, 'DULLU'), names, HSN_CITY_DISTRICT), false)
  const valley = Object.values(HSN_CITY_DISTRICT).filter(d => ['KATHMANDU', 'LALITPUR', 'BHAKTAPUR'].includes(d))
  assert.equal(valley.length, 31)
})

test('the district wins over the name: a snapshot city outside the valley stays out even when its name matches', () => {
  assert.equal(tagInValley(city(1340, 'LALITPUR'), names, HSN_CITY_DISTRICT), false)
})

test('an unknown id falls back to the normalised name set; nearby locations are not used', () => {
  assert.equal(tagInValley(city(99001, 'KALANKI'), names, HSN_CITY_DISTRICT), true)
  assert.equal(tagInValley(city(99002, 'madhyapur-thimi'), names, HSN_CITY_DISTRICT), true)
  assert.equal(tagInValley(city(99003, 'BHARATPUR', 'KALANKI, LALITPUR'), names, HSN_CITY_DISTRICT), false)
  assert.equal(tagInValley(city(99004, 'KALANKI'), new Set(), {}), false)
})

test('the name normaliser ignores case, spaces and punctuation', () => {
  assert.equal(normHsnName(' Madhyapur  Thimi '), normHsnName('MADHYAPUR-THIMI'))
  assert.equal(names.has(normHsnName('kalanki')), true)
})
