import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolveAddressWith, cityLabel, isValleyDistrict, pinIsAt } from './resolve-address.ts'
import { normPnd, matchBranchForAddress } from '../pndBranchMatch.ts'
import { tagInValley } from './hsn-valley.ts'
import { NEPAL_PROVINCES } from '../../data/nepal-addresses.ts'
import { canonicalDistrict, NEPAL_DISTRICTS, NEPAL_DISTRICT_NAMES } from '../../data/nepal-districts.ts'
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
const deps = { normPnd, matchBranchForAddress, canonicalDistrict }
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
    { id: 3, name: 'FAKE BAZAR', nearbyLocations: 'FAKE CHOWK, FAKE PUL', inValley: false, district: 'KASKI' },
    { id: 4, name: 'KASKI', nearbyLocations: 'FAKE GAUN', inValley: false, district: 'KASKI' },
    { id: 5, name: 'FAKE HAAT', nearbyLocations: 'FAKE PUL', inValley: false, district: 'KASKI' },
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

test('zones of one city that tie are settled silently, in ranked order', () => {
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

test('a pin decides the district when the text does not confidently say another one', () => {
  // "Bafal chowk" alone is asked about (Kathmandu or Kohalpur): a pin in Lalitpur settles it.
  assert.equal(resolveBundled('Bafal chowk').confident, false)
  const r = resolveBundled('Bafal chowk', { inValley: true, pinDistrict: 'Lalitpur', extraTokens: ['Lalitpur'] })
  assert.equal(r.confident, true)
  assert.equal(r.dest.district, 'Lalitpur')
  assert.equal(r.dest.inValley, true)
  assert.deepEqual(r.candidates, [])
  assert.deepEqual(r.city, { label: 'Lalitpur', district: 'Lalitpur', source: 'pin' })
  assert.equal(r.pinDistrict, 'Lalitpur')

  // A pin settles an address that would otherwise be asked about, and outranks a pick.
  const pinned = resolveFake('Fake chowk', { pinDistrict: 'Kaski District', pick: 'hsn:1' })
  assert.deepEqual(pinned.city, { label: 'Fake Bazar, Kaski', district: 'Kaski', source: 'pin' })
  assert.deepEqual(pinned.dest.hsn, { cityId: 3, cityName: 'FAKE BAZAR' })
  assert.deepEqual(pinned.candidates, [])

  // The text and the pin agree: the pin's district, the zone the text named.
  const agree = resolveBundled('Kalanki', { pinDistrict: 'Kathmandu District', extraTokens: ['Kathmandu'] })
  assert.deepEqual(agree.city, { label: 'Kathmandu', district: 'Kathmandu', source: 'pin' })
  assert.equal(agree.dest.hsn.cityName, 'KALANKI')

  // A district the lookup names that we do not know changes nothing.
  const text = resolveBundled('Kalanki')
  assert.deepEqual(resolveBundled('Kalanki', { pinDistrict: 'Nowhere' }).city, text.city)
  assert.equal(resolveBundled('Kalanki', { pinDistrict: 'Nowhere' }).pinDistrict, undefined)
})

// ── Review fixes ────────────────────────────────────────────────────────────────────────────────

test('a tie is settled silently only when every tied city reads the same to the customer', () => {
  // Valley zones all read "Kathmandu": no question.
  const valley = resolveBundled('Bafal')
  assert.equal(valley.confident, true)
  assert.deepEqual(valley.candidates, [])
  assert.equal(valley.city.label, 'Kathmandu')

  // Two towns of one district outside the valley are two places: asked, never guessed.
  const fake = resolveFake('Fake pul')
  assert.equal(fake.confident, false)
  assert.equal(fake.city, null)
  assert.equal(fake.dest.hsn, undefined)
  assert.deepEqual(fake.candidates.map(c => c.label), ['Fake Bazar, Kaski', 'Fake Haat, Kaski'])

  // The real list: "Kathauna" is near three towns of Saptari. One candidate per town.
  const r = resolveBundled('Kathauna')
  assert.equal(r.confident, false)
  assert.equal(r.city, null)
  assert.deepEqual(r.candidates.map(c => c.label), ['Arnaha, Saptari', 'Kalyanpur, Saptari', 'Rupani, Saptari'])
  assert.deepEqual(r.candidates.map(c => c.dest.hsn.cityName), ['ARNAHA', 'KALYANPUR', 'RUPANI'])
  assert.deepEqual(resolveBundled('Khaulara').candidates.map(c => c.dest.hsn.cityName), ['BADIGAD', 'BURTIBANG'])
  assert.deepEqual(resolveBundled('Kataiya').candidates.map(c => c.dest.hsn.cityName), ['BHAIRAHAWA', 'KOTIHAWA', 'THUTIPIPAL'])
  // Picking one of them decides.
  assert.equal(resolveBundled('Kathauna', { pick: r.candidates[1].id }).dest.hsn.cityName, 'KALYANPUR')
})

test('candidates: by score; between equal scores Kathmandu valley first, then by name', () => {
  const kalimati = resolveBundled('Kalimati').candidates.map(c => c.label)
  assert.equal(kalimati[0], 'Kathmandu')
  assert.deepEqual(kalimati.slice(1), [...kalimati.slice(1)].sort((a, b) => a.localeCompare(b))) // equal scores: by name
  assert.equal(resolveBundled('Balaju chowk').candidates[0].label, 'Kathmandu')

  // Exact names outrank a weak valley match: Kathmandu is not listed ahead of them.
  const named = resolveBundled('Birtamod, Damak, Bafal chowk').candidates.map(c => c.label)
  assert.deepEqual(named.slice(0, 3), ['Birtamod, Jhapa', 'Damak, Jhapa', 'Kathmandu'])

  // Invented: a higher score is first; among equal scores the valley zone, then by name.
  const cities = [
    { id: 1, name: 'ZETA TOWN', nearbyLocations: 'SAME PLACE', inValley: false, district: 'KASKI' },
    { id: 2, name: 'ALPHA TOWN', nearbyLocations: 'SAME', inValley: false, district: 'MORANG' },
    { id: 3, name: 'BETA TOWN', nearbyLocations: 'SAME', inValley: false, district: 'JHAPA' },
    { id: 4, name: 'VALLEY ZONE', nearbyLocations: 'SAME', inValley: true, district: 'BHAKTAPUR' },
  ]
  const r = resolveAddressWith({ provinces: NEPAL_PROVINCES, pndBranches: [], hsnCities: cities }, 'Same place', undefined, deps)
  assert.equal(r.confident, false)
  assert.deepEqual(r.candidates.map(c => c.label), ['Zeta Town, Kaski', 'Bhaktapur', 'Alpha Town, Morang', 'Beta Town, Jhapa'])
})

test('text that confidently names another district than the pin: both are offered, the text first', () => {
  const hint = { inValley: true, pinDistrict: 'Kathmandu', extraTokens: ['Kathmandu'] }
  const r = resolveBundled('Lakeside, Pokhara', hint)
  assert.equal(r.confident, false)
  assert.equal(r.city, null)
  assert.equal(r.dest.district, undefined) // nothing of either place: no partner is asked yet
  assert.equal(r.dest.hsn, undefined)
  assert.equal(r.pinDistrict, 'Kathmandu')
  assert.deepEqual(r.candidates.map(c => c.label), ['Pokhara, Kaski', 'Kathmandu'])
  assert.equal(r.candidates[0].dest.hsn.cityName, 'POKHARA')
  assert.equal(r.candidates[0].dest.inValley, false) // the text's place keeps its own valley flag
  assert.equal(r.candidates[1].dest.district, 'Kathmandu')

  // The customer says which: the typed place (by candidate id or by district), or the pin.
  const typed = resolveBundled('Lakeside, Pokhara', { ...hint, pick: r.candidates[0].id })
  assert.deepEqual(typed.city, { label: 'Pokhara, Kaski', district: 'Kaski', source: 'pick' })
  assert.equal(typed.candidates.length, 2)
  assert.equal(resolveBundled('Lakeside, Pokhara', { ...hint, pick: 'place:Kaski' }).dest.hsn.cityName, 'POKHARA')
  const pinned = resolveBundled('Lakeside, Pokhara', { ...hint, pick: r.candidates[1].id })
  assert.deepEqual(pinned.city, { label: 'Kathmandu', district: 'Kathmandu', source: 'pin' })

  // The pin's coordinates only belong on a destination in the pin's district.
  assert.equal(pinIsAt(pinned.dest, pinned.pinDistrict), true)
  assert.equal(pinIsAt(typed.dest, typed.pinDistrict), false)
  assert.equal(pinIsAt(r.dest, r.pinDistrict), false)
  assert.equal(pinIsAt({ district: 'Kaski' }, undefined), true) // no known pin district: as before

  // Inside the valley the pin always decides, whatever zone or district the text names.
  const kalanki = resolveBundled('Kalanki', { inValley: true, pinDistrict: 'Lalitpur', extraTokens: ['Lalitpur'] })
  assert.deepEqual(kalanki.city, { label: 'Lalitpur', district: 'Lalitpur', source: 'pin' })
  assert.deepEqual(kalanki.candidates, [])
})

test('all 77 districts, one canonical name each, whatever the spelling', () => {
  assert.equal(NEPAL_DISTRICTS.length, 77)
  assert.equal(new Set(NEPAL_DISTRICT_NAMES).size, 77)
  assert.equal(new Set(NEPAL_DISTRICTS.map(d => d.province)).size, 7)
  for (const d of NEPAL_DISTRICTS) assert.equal(canonicalDistrict(d.name), d.name)

  // Every district nepal-addresses lists is spelled the same here, under the same province.
  for (const p of NEPAL_PROVINCES) for (const d of p.districts) {
    assert.equal(canonicalDistrict(d.name), d.name, d.name)
    assert.equal(NEPAL_DISTRICTS.find(x => x.name === d.name)?.province, p.name, d.name)
  }

  // Every district of the courier list maps to a canonical one, and together they cover all 77.
  const courier = new Set([...Object.values(HSN_CITY_DISTRICT), ...HSN_BUNDLED_CITIES.map(c => c.district).filter(Boolean)])
  const mapped = new Set()
  for (const d of courier) {
    const c = canonicalDistrict(d)
    assert.ok(c, `no canonical district for ${d}`)
    mapped.add(c)
  }
  assert.equal(mapped.size, 77)

  // The map geocoder's spellings and the courier's.
  for (const [spelled, name] of [
    ['Makawanpur', 'Makwanpur'], ['Chitawan', 'Chitwan'], ['Tanahun', 'Tanahu'], ['Sindhupalchowk', 'Sindhupalchok'],
    ['Kapilvastu', 'Kapilbastu'], ['Dhanusa', 'Dhanusha'], ['Nawalpur', 'Nawalparasi East'], ['Kavre', 'Kavre'],
    ['KAVREPALANCHOK', 'Kavre'], ['Kavrepalanchok District', 'Kavre'], ['NAWALPARASI WEST', 'Nawalparasi (Bardaghat Susta West)'],
    ['NAWALPARASI EAST', 'Nawalparasi East'], ['Kathmandu District', 'Kathmandu'], ['  lalitpur ', 'Lalitpur'],
  ]) assert.equal(canonicalDistrict(spelled), name, spelled)
  for (const no of ['Nowhere', '', null, undefined, 'District']) assert.equal(canonicalDistrict(no), undefined)
})

test('district spellings through the resolver: a pick or a pin in any spelling keeps the courier city', () => {
  // The chooser sends the canonical name; the courier list says KAVREPALANCHOK.
  for (const pick of ['place:Kavre', 'place:Kavrepalanchok', 'place:KAVREPALANCHOK']) {
    const r = resolveBundled('Banepa', { pick })
    assert.deepEqual(r.city, { label: 'Banepa, Kavre', district: 'Kavre', source: 'pick' }, pick)
    assert.equal(r.dest.hsn.cityName, 'BANEPA', pick)
  }
  // A district nepal-addresses does not list is still a real one.
  assert.deepEqual(resolveBundled('ghar ko najik', { pick: 'place:Humla' }).city, { label: 'Humla', district: 'Humla', source: 'pick' })

  // The geocoder's spelling of a pin's district.
  const hetauda = resolveBundled('Hetauda', { pinDistrict: 'Makawanpur', extraTokens: ['Makawanpur'] })
  assert.deepEqual(hetauda.city, { label: 'Hetauda, Makwanpur', district: 'Makwanpur', source: 'pin' })
  assert.equal(hetauda.dest.hsn.cityName, 'HETAUDA')
  assert.equal(resolveBundled('ghar', { pinDistrict: 'Chitawan' }).city.label, 'Chitwan')
  assert.equal(resolveBundled('ghar', { pinDistrict: 'Nawalpur' }).city.label, 'Nawalparasi East')

  // A district named in the text boosts the courier's cities in it, however the courier spells it.
  assert.equal(resolveBundled('Banepa, Kavre').dest.hsn.cityName, 'BANEPA')
})

test('a pin is only questioned by a place named outright, never by a nearby-name hit', () => {
  const ktm = { inValley: true, pinDistrict: 'Kathmandu', extraTokens: ['Kathmandu'] }
  // Ordinary detail a customer adds after pinning: some of it matches a far town's nearby list.
  for (const text of ['house 12', 'near hospital', 'Shanti tole, house 7', 'second floor, blue gate', 'opposite the school', 'House 12, near the temple']) {
    const r = resolveBundled(text, ktm)
    assert.equal(r.confident, true, text)
    assert.deepEqual(r.candidates, [], text)
    assert.equal(r.city.source, 'pin', text)
    assert.equal(r.dest.district, 'Kathmandu', text)
  }
  // A valley district against a valley pin follows the pin.
  const lalitpur = resolveBundled('Balkumari, Kathmandu', { inValley: true, pinDistrict: 'Lalitpur', extraTokens: ['Lalitpur'] })
  assert.deepEqual(lalitpur.city, { label: 'Lalitpur', district: 'Lalitpur', source: 'pin' })
  assert.deepEqual(lalitpur.candidates, [])
  assert.equal(resolveBundled('Bhaktapur', ktm).city.source, 'pin')

  // A city, a municipality or a district named outright elsewhere still asks, the text first.
  for (const [text, first] of [['Lakeside, Pokhara', 'Pokhara, Kaski'], ['Dharan', null], ['ghar, Humla', null], ['Kaski', null]]) {
    const r = resolveBundled(text, ktm)
    assert.equal(r.confident, false, text)
    assert.equal(r.city, null, text)
    assert.equal(r.candidates.length, 2, text)
    if (first) assert.equal(r.candidates[0].label, first, text)
    assert.equal(r.candidates[1].label, 'Kathmandu', text)
  }
  assert.match(resolveBundled('Dharan', ktm).candidates[0].label, /Dharan/)
})
