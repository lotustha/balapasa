import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolveAddressWith, cityLabel, isValleyDistrict } from './resolve-address.ts'
import { normPnd, matchBranchForAddress } from '../pndBranchMatch.ts'
import { tagInValley } from './hsn-valley.ts'
import { NEPAL_PROVINCES } from '../../data/nepal-addresses.ts'
import { HSN_CITY_DISTRICT } from '../../data/hsn-districts.ts'
import { HSN_BUNDLED_CITIES } from '../../data/hsn-cities.ts'

// The real Hello Service city list (571 cities) and the invented Pick & Drop branches.
const snap = JSON.parse(readFileSync(new URL('../../../scripts/delivery/hsn-cities.snapshot.json', import.meta.url), 'utf8'))
const pnd = JSON.parse(readFileSync(new URL('../../../scripts/vendor/fixtures/courier/pnd-branches.json', import.meta.url), 'utf8'))

const hsnCities = snap.map(c => {
  const row = { id: c.id, name: c.name, nearbyLocations: c.nearby_locations || null }
  return { ...row, inValley: tagInValley(row, new Set(), HSN_CITY_DISTRICT), district: HSN_CITY_DISTRICT[c.id] }
})
const lists = { provinces: NEPAL_PROVINCES, pndBranches: pnd.message.data.branches, hsnCities }
const deps = { normPnd, matchBranchForAddress }
const resolve = (text, hint) => resolveAddressWith(lists, text, hint, deps)
const withoutText = dest => ({ ...dest, text: undefined })

test('a valley address resolves to its Hello Service city, district and Pick & Drop branch', () => {
  const r = resolve('Kalanki, Kathmandu, near Bafal chowk')
  assert.equal(r.confident, true)
  assert.deepEqual(r.candidates, [])
  assert.deepEqual(r.dest.hsn, { cityId: 1175, cityName: 'KALANKI' })
  assert.equal(r.dest.inValley, true)
  assert.equal(r.dest.district, 'Kathmandu')
  assert.equal(r.dest.text, 'Kalanki, Kathmandu, near Bafal chowk')
  // Only the branch: an area would be sent to Pick & Drop as city_area.
  assert.deepEqual(r.dest.pnd, { branch: 'FAKE VALLEY HUB' })
})

test('New Baneshwor resolves to BANESHWOR', () => {
  const r = resolve('New Baneshwor')
  assert.equal(r.dest.hsn?.cityName, 'BANESHWOR')
  assert.equal(r.dest.hsn?.cityId, 1455)
  assert.equal(r.confident, true)
})

test('a place named only in nearby locations resolves to that city', () => {
  // "Bafal" is a nearby location of SWOYAMBHU and of no other city.
  const r = resolve('Bafal')
  assert.equal(r.dest.hsn?.cityName, 'SWOYAMBHU')
  assert.equal(r.confident, true)
})

test('Lakeside Pokhara is POKHARA, not PUMDI POKHARA, and outside the valley', () => {
  const r = resolve('Lakeside Pokhara')
  assert.deepEqual(r.dest.hsn, { cityId: 1340, cityName: 'POKHARA' })
  assert.equal(r.dest.inValley, false)
  assert.equal(r.dest.district, 'Kaski')
  assert.equal(r.dest.municipality, 'Pokhara')
  assert.equal(r.dest.pnd?.branch, 'FAKE LAKESIDE')
  assert.equal(r.confident, true)
})

test('the two-word city wins when both words are typed', () => {
  assert.equal(resolve('Pumdi Pokhara').dest.hsn?.cityName, 'PUMDI POKHARA')
})

test('text that names no place gives nothing, without throwing', () => {
  const r = resolve('ghar ko najik')
  assert.equal(r.dest.hsn, undefined)
  assert.equal(r.dest.pnd, undefined)
  assert.equal(r.dest.district, undefined)
  assert.equal(r.dest.inValley, false)
  assert.equal(r.confident, false)
  assert.deepEqual(r.candidates, [])
})

test('case, spaces and punctuation do not change the result', () => {
  const a = resolve('Pokhara')
  assert.deepEqual(withoutText(resolve('pokhara ').dest), withoutText(a.dest))
  assert.deepEqual(withoutText(resolve('POKHARA,').dest), withoutText(a.dest))
  assert.equal(resolve('POKHARA,').confident, a.confident)
})

test('an empty or very long text does not throw', () => {
  const empty = resolve('')
  assert.equal(empty.confident, false)
  assert.deepEqual(empty.candidates, [])
  assert.equal(empty.dest.hsn, undefined)
  const long = 'Kalanki, Kathmandu, near Bafal chowk '.repeat(60).slice(0, 2000)
  assert.equal(long.length, 2000)
  assert.equal(resolve(long).dest.hsn?.cityName, 'KALANKI')
  assert.doesNotThrow(() => resolve('x'.repeat(2000)))
})

test('an ambiguous place gives up to five candidates and no city; hint.pick selects one', () => {
  // "Kalimati" is a nearby location of six cities.
  const r = resolve('Kalimati')
  assert.equal(r.confident, false)
  assert.equal(r.dest.hsn, undefined)
  assert.equal(r.candidates.length, 5)
  assert.equal(new Set(r.candidates.map(c => c.id)).size, 5)
  for (const c of r.candidates) assert.ok(c.dest.hsn && c.label)

  const kalanki = r.candidates.find(c => c.dest.hsn.cityName === 'KALANKI')
  assert.ok(kalanki, 'KALANKI is among the candidates')
  const picked = resolve('Kalimati', { pick: kalanki.id })
  assert.equal(picked.confident, true)
  assert.deepEqual(picked.dest.hsn, { cityId: 1175, cityName: 'KALANKI' })
  assert.equal(picked.dest.inValley, true)
  assert.deepEqual(picked.dest, kalanki.dest)
})

test('a district name decides between cities that share a nearby location', () => {
  const r = resolve('Kalimati, Kaski')
  assert.equal(r.dest.hsn?.cityName, 'POKHARA')
  assert.equal(r.confident, true)
})

test('an unknown pick is ignored', () => {
  assert.equal(resolve('Kalimati', { pick: 'hsn:999999' }).confident, false)
})

test('hint.inValley (from a pin) overrides the city tag, and extraTokens are matched', () => {
  assert.equal(resolve('Lakeside Pokhara', { inValley: true }).dest.inValley, true)
  const r = resolve('ghar ko najik', { extraTokens: ['Kalanki'] })
  assert.equal(r.dest.hsn?.cityName, 'KALANKI')
})

test('an inactive Pick & Drop branch is never chosen', () => {
  assert.equal(resolve('Nowhere').dest.pnd, undefined)
})

test('a municipality named apart from its district is preferred to the one sharing its name', () => {
  const r = resolve('Sitapaila marga, Nagarjun, Kathmandu')
  assert.equal(r.dest.district, 'Kathmandu')
  assert.equal(r.dest.municipality, 'Nagarjun')
  assert.equal(r.dest.inValley, true)
})

test('a municipality with no Hello Service city still sets the district and the valley flag', () => {
  const r = resolveAddressWith({ ...lists, hsnCities: [] }, 'Kirtipur', undefined, deps)
  assert.equal(r.dest.hsn, undefined)
  assert.equal(r.dest.district, 'Kathmandu')
  assert.equal(r.dest.municipality, 'Kirtipur')
  assert.equal(r.dest.inValley, true)
  assert.equal(r.confident, true)
})

test('the bundled city list (used while hsn_cities is empty) is the snapshot, tagged like a sync', () => {
  assert.equal(HSN_BUNDLED_CITIES.length, 571)
  const byId = new Map(hsnCities.map(c => [c.id, c]))
  for (const c of HSN_BUNDLED_CITIES) {
    const want = byId.get(c.id)
    assert.deepEqual(c, { id: want.id, name: want.name, nearbyLocations: want.nearbyLocations, inValley: want.inValley, district: want.district ?? null }, String(c.id))
  }
})

test('with the bundled list, an address naming only a neighbourhood resolves; with no list it does not', () => {
  const bundled = { ...lists, hsnCities: HSN_BUNDLED_CITIES }
  for (const text of ['Kalanki, near Bafal chowk', 'New Baneshwor', 'Chabahil ganesthan', 'Baneshwor, near Everest hotel']) {
    const r = resolveAddressWith(bundled, text, undefined, deps)
    assert.equal(r.confident, true, text)
    assert.equal(r.dest.inValley, true, text)
    assert.equal(r.dest.district, 'Kathmandu', text)
    assert.deepEqual(r.dest.pnd, { branch: 'FAKE VALLEY HUB' }, text)
    const none = resolveAddressWith({ ...lists, hsnCities: [] }, text, undefined, deps)
    assert.equal(none.confident, false, text)
    assert.equal(none.candidates.length, 0, text)
  }
  // An ambiguous one asks which area instead of guessing.
  assert.ok(resolveAddressWith(bundled, 'Balaju chowk', undefined, deps).candidates.length > 0)
})

// ── The city in the customer's terms (owner's additions of 2026-12-08) ──────────────────────────

const bundledLists = { ...lists, hsnCities: HSN_BUNDLED_CITIES }
const resolveBundled = (text, hint) => resolveAddressWith(bundledLists, text, hint, deps)

// Invented cities: one neighbourhood name shared by two zones of Kathmandu and a town in Kaski.
const fakeLists = {
  provinces: NEPAL_PROVINCES,
  pndBranches: [],
  hsnCities: [
    { id: 1, name: 'FAKE NORTH', nearbyLocations: 'FAKE CHOWK, FAKE TOLE', inValley: true, district: 'KATHMANDU' },
    { id: 2, name: 'FAKE WEST', nearbyLocations: 'FAKE CHOWK, FAKE TOLE', inValley: true, district: 'KATHMANDU' },
    { id: 3, name: 'FAKE BAZAR', nearbyLocations: 'FAKE CHOWK', inValley: false, district: 'KASKI' },
    { id: 4, name: 'KASKI', nearbyLocations: 'FAKE GAUN', inValley: false, district: 'KASKI' },
  ],
}
const resolveFake = (text, hint) => resolveAddressWith(fakeLists, text, hint, deps)

test('cityLabel: the district in the valley, "Town, District" outside it, just the name when they are the same', () => {
  assert.equal(cityLabel({ town: 'Swoyambhu', district: 'Kathmandu' }), 'Kathmandu')
  assert.equal(cityLabel({ town: 'Patan', district: 'Lalitpur', inValley: false }), 'Lalitpur') // the district decides, not the flag
  assert.equal(cityLabel({ town: 'Birtamod', district: 'Jhapa' }), 'Birtamod, Jhapa')
  assert.equal(cityLabel({ town: 'KASKI', district: 'Kaski' }), 'Kaski')
  assert.equal(cityLabel({ district: 'Kaski' }), 'Kaski')
  assert.equal(cityLabel({ town: 'Fake Town' }), 'Fake Town')
  assert.equal(cityLabel({ town: 'Fake Zone', inValley: true }), 'Fake Zone') // nothing else is known
  assert.equal(cityLabel({}), null)
  assert.equal(isValleyDistrict('BHAKTAPUR'), true)
  assert.equal(isValleyDistrict('Kaski'), false)
  assert.equal(isValleyDistrict(undefined), false)
  // Through the resolver: a town named like its district, and a town in another district.
  assert.equal(resolveFake('Fake gaun').city.label, 'Kaski')
  assert.equal(resolveBundled('Birtamod').city.label, 'Birtamod, Jhapa')
  assert.equal(resolveBundled('Lakeside Pokhara').city.label, 'Pokhara, Kaski')
})

test('"Bafal" against the bundled list: Kathmandu, in the valley, nothing to ask', () => {
  for (const text of ['Bafal', 'Bafal, Kathmandu', 'Bafal ktm']) {
    const r = resolveBundled(text)
    assert.equal(r.confident, true, text)
    assert.equal(r.dest.district, 'Kathmandu', text)
    assert.equal(r.dest.inValley, true, text)
    assert.deepEqual(r.candidates, [], text)
    assert.deepEqual(r.city, { label: 'Kathmandu', district: 'Kathmandu', source: 'text' }, text)
    assert.ok(r.dest.hsn, text) // a courier zone is still chosen, silently
  }
  // "Bafal, Kathmandu" ties SWOYAMBHU with KTM (both Kathmandu): the first in ranked order is taken.
  assert.equal(resolveBundled('Bafal, Kathmandu').dest.hsn.cityName, 'SWOYAMBHU')
})

test('zones of one district that tie are settled silently, in ranked order', () => {
  const r = resolveFake('Fake tole')
  assert.equal(r.confident, true)
  assert.deepEqual(r.candidates, [])
  assert.deepEqual(r.dest.hsn, { cityId: 1, cityName: 'FAKE NORTH' })
  assert.deepEqual(r.city, { label: 'Kathmandu', district: 'Kathmandu', source: 'text' })
})

test('a name shared by zones in two districts: one candidate per district, in the customer\'s terms', () => {
  const r = resolveFake('Fake chowk')
  assert.equal(r.confident, false)
  assert.equal(r.city, null)
  assert.equal(r.dest.hsn, undefined)
  assert.deepEqual(r.candidates.map(c => [c.id, c.label]), [['hsn:1', 'Kathmandu'], ['hsn:3', 'Fake Bazar, Kaski']])
  assert.equal(r.candidates[0].dest.district, 'Kathmandu')
  assert.equal(r.candidates[1].dest.district, 'Kaski')

  // The real list: never two candidates with one label, never more than five.
  for (const text of ['Kalimati', 'Balaju chowk', 'Buspark', 'Bafal chowk']) {
    const c = resolveBundled(text).candidates
    assert.ok(c.length > 1 && c.length <= 5, text)
    assert.equal(new Set(c.map(x => x.label)).size, c.length, text)
  }
})

test('a pick keeps the candidates and marks the city as picked', () => {
  const asked = resolveFake('Fake chowk')
  const r = resolveFake('Fake chowk', { pick: 'hsn:3' })
  assert.equal(r.confident, true)
  assert.deepEqual(r.candidates, asked.candidates)
  assert.deepEqual(r.city, { label: 'Fake Bazar, Kaski', district: 'Kaski', source: 'pick' })
  assert.deepEqual(r.dest.hsn, { cityId: 3, cityName: 'FAKE BAZAR' })
})

test('place:<district> works for any real district; an unknown one is ignored', () => {
  // A district the text matched a zone in: that zone is used.
  const kaski = resolveFake('Fake chowk', { pick: 'place:Kaski' })
  assert.deepEqual(kaski.city, { label: 'Fake Bazar, Kaski', district: 'Kaski', source: 'pick' })
  assert.deepEqual(kaski.dest.hsn, { cityId: 3, cityName: 'FAKE BAZAR' })
  assert.equal(kaski.candidates.length, 2)

  // A district the text says nothing about (chosen from the list), over a confident text.
  const text = resolveBundled('Bafal')
  const morang = resolveBundled('Bafal', { pick: 'place:Morang' })
  assert.equal(morang.confident, true)
  assert.equal(morang.dest.district, 'Morang')
  assert.equal(morang.dest.inValley, false)
  assert.equal(morang.dest.hsn, undefined)
  assert.deepEqual(morang.city, { label: 'Morang', district: 'Morang', source: 'pick' })
  assert.deepEqual(morang.candidates, [])
  // Any case, and a district only the courier list names.
  assert.equal(resolveBundled('ghar ko najik', { pick: 'place:lalitpur' }).dest.district, 'Lalitpur')
  assert.equal(resolveBundled('ghar ko najik', { pick: 'place:Baitadi' }).city.label, 'Baitadi')

  const unknown = resolveBundled('Bafal', { pick: 'place:Nowhere' })
  assert.deepEqual(unknown.city, text.city)
  assert.deepEqual(unknown.dest, text.dest)
  assert.equal(resolveBundled('ghar ko najik', { pick: 'place:Nowhere' }).confident, false)
})

test('a pin decides the district: Lalitpur over text that matched a Kathmandu zone', () => {
  const text = resolveBundled('Kalanki')
  assert.equal(text.dest.district, 'Kathmandu')
  assert.equal(text.dest.hsn.cityName, 'KALANKI')

  const r = resolveBundled('Kalanki', { inValley: true, pinDistrict: 'Lalitpur', extraTokens: ['Lalitpur'] })
  assert.equal(r.confident, true)
  assert.equal(r.dest.district, 'Lalitpur')
  assert.equal(r.dest.inValley, true)
  assert.notEqual(r.dest.hsn?.cityName, 'KALANKI') // the Kathmandu zone is dropped
  assert.deepEqual(r.candidates, [])
  assert.deepEqual(r.city, { label: 'Lalitpur', district: 'Lalitpur', source: 'pin' })

  // A pin settles an address that would otherwise be asked about, and outranks a pick.
  const pinned = resolveFake('Fake chowk', { pinDistrict: 'Kaski District', pick: 'hsn:1' })
  assert.deepEqual(pinned.city, { label: 'Fake Bazar, Kaski', district: 'Kaski', source: 'pin' })
  assert.deepEqual(pinned.dest.hsn, { cityId: 3, cityName: 'FAKE BAZAR' })
  assert.deepEqual(pinned.candidates, [])

  // A district the lookup names that we do not know changes nothing.
  assert.deepEqual(resolveBundled('Kalanki', { pinDistrict: 'Nowhere' }).city, text.city)
})
