import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pndQuoteInputs } from './pnd-inputs.ts'
import { addressAtoms, firstBranchForArea, matchBranchForAddress } from '../../pndBranchMatch.ts'

// Invented branches. A is listed first and its area merely contains the city
// name; B lists the city as an exact area token.
const BRANCHES = [
  { name: 'FAKE PATAN', branch_name: 'FAKE PATAN HUB', area: ['FAKE Lalitpur Valley'], status: 'Active' },
  { name: 'FAKE SATDOBATO', branch_name: 'FAKE SATDOBATO', area: ['Lalitpur, FAKE Kusunti'], status: 'Active' },
]

test('the two branch lookups can disagree for one city, so estimate must keep the city-only one', () => {
  // What estimate always did: resolveBranchForArea(city), i.e. firstBranchForArea.
  assert.equal(firstBranchForArea(BRANCHES, 'Lalitpur')?.branch_name, 'FAKE PATAN HUB')
  // What estimate would do if it passed atoms: calculatePndRates matches [city, city].
  assert.equal(matchBranchForAddress(BRANCHES, ['Lalitpur', 'Lalitpur'])?.branch.branch_name, 'FAKE SATDOBATO')
})

test('estimate (cityOnly) passes no atoms, location or city_area, so only the city lookup runs', () => {
  const r = pndQuoteInputs({ text: 'FAKE Street 1, Lalitpur', district: 'Lalitpur', inValley: true, cityOnly: true }, addressAtoms)
  assert.deepEqual(r, { toCity: 'Lalitpur', destinationBranchOverride: undefined })
  assert.equal(r.destinationAtoms, undefined)
})

test('cityOnly still honours an explicit branch choice', () => {
  const r = pndQuoteInputs({ text: 'x', district: 'Lalitpur', inValley: true, cityOnly: true, pnd: { branch: ' FAKE PATAN HUB ' } }, addressAtoms)
  assert.equal(r.destinationBranchOverride, 'FAKE PATAN HUB')
})

test('coverage with only district and municipality still matches on them, as the old coverage route did', () => {
  const r = pndQuoteInputs({
    text: 'Lalitpur Metro, Lalitpur', district: 'Lalitpur', municipality: 'Lalitpur Metro', inValley: true,
    parts: { province: undefined, ward: undefined, street: undefined, tole: undefined, landmark: undefined },
  }, addressAtoms)
  assert.deepEqual(r.destinationAtoms, ['Lalitpur', 'Lalitpur Metro'])
  assert.equal(r.location, undefined)
  assert.equal(r.cityArea, undefined)
})

test('coverage with full parts keeps the old atom order and location/city_area', () => {
  const r = pndQuoteInputs({
    text: 'x', district: 'Kathmandu', municipality: 'FAKE Muni', inValley: true,
    parts: { province: 'Bagmati', ward: '4', street: ' FAKE Marg ', tole: 'FAKE Tole', landmark: 'FAKE Temple' },
  }, addressAtoms)
  assert.deepEqual(r.destinationAtoms, ['Bagmati', 'Kathmandu', 'FAKE Muni', '4', ' FAKE Marg ', 'FAKE Tole', 'FAKE Temple'])
  assert.equal(r.location, 'FAKE Marg')
  assert.equal(r.cityArea, 'FAKE Tole')
})

test('a chosen area wins over the tole for city_area', () => {
  const r = pndQuoteInputs({ text: 'x', district: 'Kathmandu', inValley: true, pnd: { branch: 'B', area: 'FAKE Area' }, parts: { tole: 'FAKE Tole' } }, addressAtoms)
  assert.equal(r.cityArea, 'FAKE Area')
})

test('without parts or cityOnly, the free-text address is split into atoms', () => {
  const r = pndQuoteInputs({ text: 'FAKE Marg, FAKE Tole/Kathmandu', inValley: true }, addressAtoms)
  assert.equal(r.toCity, 'Kathmandu')
  assert.deepEqual(r.destinationAtoms, ['FAKE Marg', 'FAKE Tole', 'Kathmandu'])
})

test('firstBranchForArea skips inactive branches and matches on name too', () => {
  const list = [
    { name: 'FAKE ONE', branch_name: 'FAKE ONE', area: ['Lalitpur'], status: 'Inactive' },
    { name: 'Lalitpur', branch_name: 'FAKE TWO', area: [], status: 'Active' },
  ]
  assert.equal(firstBranchForArea(list, 'lalit pur')?.branch_name, 'FAKE TWO')
  assert.equal(firstBranchForArea(list, ''), null)
})
