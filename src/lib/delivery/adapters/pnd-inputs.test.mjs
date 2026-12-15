import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pndQuoteInputs } from './pnd-inputs.ts'
import { addressAtoms, branchForCity, firstBranchForArea, matchBranchForAddress } from '../../pndBranchMatch.ts'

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

test('a city named exactly by a branch wins over an earlier branch whose area only contains the name', () => {
  // Invented, after the live list: an earlier branch covers "...POKHARATHOK", the city's own branch comes later.
  const list = [
    { name: 'FAKE ARYA', branch_name: 'FAKE ARYA BHANJYANG', area: ['FAKE POKHARATHOK', 'FAKE BHANJYANG'], status: 'Active' },
    { name: 'FAKE CITY', branch_name: 'FAKECITY', area: ['FAKE LAKESIDE'], status: 'Active' },
  ]
  list[0].area.push('FAKECITYTHOK')
  assert.equal(firstBranchForArea(list, 'Fakecity')?.branch_name, 'FAKECITY')
  // An exact area entry also beats a partial one listed earlier.
  const areas = [
    { name: 'A', branch_name: 'FAKE A', area: ['FAKE TOWNSIDE'], status: 'Active' },
    { name: 'B', branch_name: 'FAKE B', area: ['FAKE TOWN'], status: 'Active' },
  ]
  assert.equal(firstBranchForArea(areas, 'Fake Town')?.branch_name, 'FAKE B')
  // Inactive branches are still skipped.
  assert.equal(firstBranchForArea([{ ...list[1], status: 'Inactive' }, list[0]], 'Fakecity')?.branch_name, 'FAKE ARYA BHANJYANG')
})

test('a city is priced at its own branch, else at the branch booking would choose', () => {
  // A far branch listing a tole with the city's name does not beat the city's own branch.
  const own = [
    { name: 'FAKE FAR WEST', branch_name: 'FAKE SUKKHAD', area: ['FAKEJANAK', 'FAKE OTHER'], status: 'Active' },
    { name: 'FAKEJANAK', branch_name: 'FAKEJANAK', area: ['FAKE BAZAR'], status: 'Active' },
  ]
  assert.equal(branchForCity(own, 'Fakejanak')?.branch_name, 'FAKEJANAK')
  // No branch has the name: booking's rule (exact area coverage) decides.
  const cover = [
    { name: 'FAKE HUB', branch_name: 'FAKE HANUMAN', area: ['FAKEINARU'], status: 'Active' },
    { name: 'FAKE ELSE', branch_name: 'FAKE ELSE', area: ['FAKEINARUWA BAZAR'], status: 'Active' },
  ]
  assert.equal(branchForCity(cover, 'Fakeinaru')?.branch_name, 'FAKE HANUMAN')
  // The Pokhara case: the city's own branch, not an earlier one whose area contains the name.
  const pok = [
    { name: 'FAKE ARYA', branch_name: 'FAKE ARYA BHANJYANG', area: ['FAKECITYTHOK'], status: 'Active' },
    { name: 'FAKECITY', branch_name: 'FAKECITY', area: ['FAKE LAKESIDE'], status: 'Active' },
  ]
  assert.equal(branchForCity(pok, 'Fakecity')?.branch_name, 'FAKECITY')
  assert.equal(branchForCity(pok, '  '), null)
  assert.equal(branchForCity([{ ...pok[1], status: 'Inactive' }], 'Fakecity'), null)
})

test('a one-to-three letter area entry never captures a city by being inside its name', () => {
  const list = [
    { name: 'FAKE BELTAR', branch_name: 'FAKE BELTAR', area: ['B', 'A', '2'], status: 'Active' },
    { name: 'FAKE TOWN', branch_name: 'FAKE TOWN', area: ['FAKE BANESHWORPUR'], status: 'Active' },
  ]
  assert.equal(firstBranchForArea(list, 'Fake Baneshwor')?.branch_name, 'FAKE TOWN')
  assert.equal(firstBranchForArea(list, 'Nowhereville'), null)
})

test('booking: a city\'s own branch beats a far branch that lists a tole with its name', () => {
  const list = [
    { name: 'FAKE SUKKHAD', branch_name: 'FAKE SUKKHAD', area: ['FAKEJANAK', 'FAKE BAZAR'], status: 'Active' },
    { name: 'FAKEJANAK', branch_name: 'FAKEJANAK', area: ['FAKE MILL'], status: 'Active' },
  ]
  assert.equal(matchBranchForAddress(list, ['Fakejanak'])?.branch.branch_name, 'FAKEJANAK')
  assert.equal(matchBranchForAddress(list, ['Ward 4', 'Fakejanak'])?.branch.branch_name, 'FAKEJANAK')
  // The address names the far place too: it is that tole.
  assert.equal(matchBranchForAddress(list, ['Fakejanak', 'Fake Sukkhad'])?.branch.branch_name, 'FAKE SUKKHAD')
})

test('booking: a tole named like a far branch keeps the branch that covers it', () => {
  // After the live list: LEKHNATH covers BAGMARA (a Pokhara tole); a branch named BAGMARA is elsewhere.
  const list = [
    { name: 'FAKE LEKHNATH', branch_name: 'FAKE LEKHNATH', area: ['FAKEBAGMARA', 'FAKE TALCHOWK'], status: 'Active' },
    { name: 'FAKEBAGMARA', branch_name: 'FAKEBAGMARA', area: ['FAKEBAGMARA CHOWK', 'FAKEBAGMARA BAZAR'], status: 'Active' },
    { name: 'FAKEPOKH', branch_name: 'FAKEPOKH', area: ['FAKE LAKESIDE'], status: 'Active' },
  ]
  // The tole is covered (LEKHNATH lists it): that branch, not the city's hub nor the far namesake.
  assert.equal(matchBranchForAddress(list, ['Fakebagmara', 'Fakepokh'])?.branch.branch_name, 'FAKE LEKHNATH')
  assert.notEqual(matchBranchForAddress(list, ['Fakebagmara', 'Fake Talchowk'])?.branch.branch_name, 'FAKEBAGMARA')
})

test('booking: Chapagaun still goes to the branch that covers it, not the CHAPAGAUN hub', () => {
  const list = [
    { name: 'CHAPAGAUN', branch_name: 'CHAPAGAUN', area: ['LELE'], status: 'Active' },
    { name: 'SATDOBATO', branch_name: 'SATDOBATO', area: ['CHAPAGAUN', 'IMADOL'], status: 'Active' },
  ]
  assert.equal(matchBranchForAddress(list, ['Chapagaun'])?.branch.branch_name, 'SATDOBATO')
})

test('booking: covering branches tied on area keep list order (no name bonus)', () => {
  const list = [
    { name: 'LOCAL', branch_name: 'FAKE LOCAL', area: ['FAKETOLE'], status: 'Active' },
    { name: 'VALLEY', branch_name: 'FAKEDISTRICT VALLEY', area: ['FAKEDISTRICT'], status: 'Active' },
  ]
  assert.equal(matchBranchForAddress(list, ['Faketole', 'Fakedistrict'])?.branch.branch_name, 'FAKE LOCAL')
})
