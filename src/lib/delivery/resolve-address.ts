// Address resolver: free text (plus optional hints from a map pin) -> a Destination
// carrying each partner's part: inValley (Pathao), a branch (Pick & Drop) and a city
// (Hello Service). Plain matching, no AI and no network.
//
// Pure: type imports only. normPnd and matchBranchForAddress come in through `deps`
// because a .ts value import would need allowImportingTsExtensions. The server
// wrapper that loads the lists is resolve-address-server.ts.
//
// Scoring (per Hello Service city, summed over the distinct tokens of the text):
//   exact city name          100 per word of the name (so "Pumdi Pokhara" beats "Pokhara")
//   exact nearby location     30, +10 per extra word
//   district boost            30 when the text also names the city's district
//                             (directly or through one of its municipalities)
// A city is chosen (confident) when it is the only match or beats the next by 30, or when
// every city within 30 of the top is in one district: courier zones of one city are never the
// customer's question, so the top-ranked one is taken silently.
// When no city matches at all, districts/municipalities of nepal-addresses decide.
//
// What the customer sees is a place in their own terms (`city`, and each candidate's label):
// the district, or "Town, District" for a town outside the valley. Candidates are offered only
// when they differ in those terms, one per label. A pin whose district is known decides it.

import type { Destination } from './types'
import type { Province } from '../../data/nepal-addresses'
import type { PndBranchLite } from '../pndBranchMatch'

export interface HsnCityLite {
  id: number
  name: string
  nearbyLocations: string | null
  inValley: boolean
  /** The city's district (src/data/hsn-districts.ts), when known: boosts and fills Destination.district. */
  district?: string | null
}

export interface ResolveLists {
  provinces: Province[]
  pndBranches: (PndBranchLite & { status?: string })[]
  hsnCities: HsnCityLite[]
}

export interface ResolveHint {
  /** Set from a pin: overrides the valley flag of whatever is resolved. */
  inValley?: boolean
  /** More place names (e.g. reverse-geocoded from a pin), matched like the text. */
  extraTokens?: string[]
  /** A candidate id from an earlier answer ("hsn:<id>"), or "place:<district>" for any real district. */
  pick?: string
  /**
   * The district a pin was reverse-geocoded to. When it is a known district it decides: the
   * destination is in it, cities outside it are dropped and the answer is confident.
   */
  pinDistrict?: string
}

export interface ResolveDeps {
  normPnd: (s: string) => string
  matchBranchForAddress: <T extends PndBranchLite>(branches: T[], atoms: string[]) => { branch: T; score: number } | null
}

export interface Candidate { id: string; label: string; dest: Destination }
/** The place an address was resolved to, in the customer's terms, and what decided it. */
export interface ResolvedCity { label: string; district?: string; source: 'text' | 'pin' | 'pick' }
export interface Resolved {
  dest: Destination
  confident: boolean
  candidates: Candidate[]
  /** Null while nothing is decided (not confident). */
  city: ResolvedCity | null
}

const NAME_PER_WORD = 100
const NEARBY = 30
const NEARBY_EXTRA_WORD = 10
const DISTRICT_BOOST = 30
const MARGIN = 30
const PLACE_MUNI_PER_WORD = 20
const PLACE_DISTRICT_PER_WORD = 10
const PLACE_MARGIN = 10
const MAX_CANDIDATES = 5
/** How far down the ranking candidates are looked for: several zones often share one label. */
const MAX_CANDIDATE_SCAN = 40
const MAX_GRAM = 3
/** Same floor as resolveBranchForAddress in pickndrop.ts: rejects single weak substring hits. */
const PND_MIN_SCORE = 3
const VALLEY_DISTRICTS = new Set(['kathmandu', 'lalitpur', 'bhaktapur'])

const NON_WORD = /[^\p{L}\p{M}\p{N}]+/gu
const SEGMENT_SPLIT = /[,/;.|\n]+/

type Key = (s: string) => string

const flat = (s: string) => s.toLowerCase().replace(NON_WORD, '')

/** Kathmandu, Lalitpur or Bhaktapur. */
export function isValleyDistrict(district: string | null | undefined): boolean {
  return !!district && VALLEY_DISTRICTS.has(flat(district))
}

/**
 * A resolved place as the customer reads it. Outside the valley, with one town (a courier city or
 * a municipality): "Town, District", or just the name when the town is named like its district.
 * Otherwise the district. `inValley` only counts when the district is not known.
 */
export function cityLabel(o: { town?: string | null; district?: string | null; inValley?: boolean }): string | null {
  const town = (o.town ?? '').trim()
  const district = (o.district ?? '').trim()
  const valley = district ? isValleyDistrict(district) : o.inValley === true
  if (town && !valley) {
    if (!district) return town
    return flat(town) === flat(district) ? district : `${town}, ${district}`
  }
  return district || town || null
}

function wordsOf(s: string): string[] {
  return s.replace(NON_WORD, ' ').trim().split(/\s+/).filter(Boolean)
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_m, sp: string, c: string) => sp + c.toUpperCase())
}

/** Every word and run of up to MAX_GRAM adjacent words (within one comma piece), normalised. */
function tokensOf(segments: string[], key: Key): Set<string> {
  const out = new Set<string>()
  for (const seg of segments) {
    const w = wordsOf(seg).map(key)
    for (let i = 0; i < w.length; i++) {
      let gram = ''
      for (let n = 0; n < MAX_GRAM && i + n < w.length; n++) {
        gram += w[i + n]
        if (gram) out.add(gram)
      }
    }
  }
  return out
}

interface Entry<T> { item: T; words: number }

function addTo<T>(idx: Map<string, Entry<T>[]>, k: string, e: Entry<T>) {
  if (!k) return
  const list = idx.get(k)
  if (!list) idx.set(k, [e])
  else if (!list.some(x => x.item === e.item)) list.push(e)
}

interface HsnIndex { names: Map<string, Entry<HsnCityLite>[]>; nearby: Map<string, Entry<HsnCityLite>[]> }
const hsnIndexCache = new WeakMap<HsnCityLite[], HsnIndex>()

function hsnIndex(cities: HsnCityLite[], key: Key): HsnIndex {
  const hit = hsnIndexCache.get(cities)
  if (hit) return hit
  const idx: HsnIndex = { names: new Map(), nearby: new Map() }
  for (const c of cities) {
    addTo(idx.names, key(c.name), { item: c, words: Math.max(1, wordsOf(c.name).length) })
    for (const loc of (c.nearbyLocations ?? '').split(/[,.;/]/)) {
      addTo(idx.nearby, key(loc), { item: c, words: Math.max(1, wordsOf(loc).length) })
    }
  }
  hsnIndexCache.set(cities, idx)
  return idx
}

interface PlaceHit { district: string; districtScore: number; muni?: string; muniScore: number }

function matchPlaces(provinces: Province[], tokens: Set<string>, key: Key): PlaceHit[] {
  const byDistrict = new Map<string, PlaceHit>()
  for (const p of provinces) {
    for (const d of p.districts) {
      const dk = key(d.name)
      const h: PlaceHit = byDistrict.get(dk) ?? { district: d.name, districtScore: 0, muniScore: 0 }
      if (tokens.has(dk)) h.districtScore = PLACE_DISTRICT_PER_WORD * wordsOf(d.name).length
      for (const m of d.municipalities) {
        if (!tokens.has(key(m.name))) continue
        const s = PLACE_MUNI_PER_WORD * wordsOf(m.name).length
        // On a tie, the municipality not named like its district is the more specific one.
        const better = s > h.muniScore || (s === h.muniScore && h.muni !== undefined && key(h.muni) === dk)
        if (better) { h.muni = m.name; h.muniScore = s }
      }
      if (h.districtScore + h.muniScore > 0) byDistrict.set(dk, h)
    }
  }
  return [...byDistrict.values()]
    .sort((a, b) => (b.districtScore + b.muniScore) - (a.districtScore + a.muniScore) || a.district.localeCompare(b.district))
}

const placeScore = (h: PlaceHit) => h.districtScore + h.muniScore

function isConfident(scores: number[], margin: number): boolean {
  if (scores.length === 0) return false
  return scores.length === 1 || scores[0] - scores[1] >= margin
}

export function resolveAddressWith(
  lists: ResolveLists,
  text: string,
  hint: ResolveHint | undefined,
  deps: ResolveDeps,
): Resolved {
  const key: Key = s => deps.normPnd(String(s ?? '').replace(NON_WORD, ' '))
  const raw = String(text ?? '')
  const extra = (hint?.extraTokens ?? []).filter(s => typeof s === 'string' && s.trim())
  const pieces = raw.split(SEGMENT_SPLIT).map(s => s.trim()).filter(Boolean)
  const segments = [...pieces, ...extra]
  const tokens = tokensOf(segments, key)

  // Places (district / municipality) named in the text.
  const places = matchPlaces(lists.provinces, tokens, key)
  const placeDistricts = new Set(places.map(h => key(h.district)))
  const bestPlace = isConfident(places.map(placeScore), 1) ? places[0] : undefined

  // Hello Service cities.
  const idx = hsnIndex(lists.hsnCities, key)
  const scored = new Map<HsnCityLite, number>()
  const add = (c: HsnCityLite, s: number) => scored.set(c, (scored.get(c) ?? 0) + s)
  for (const t of tokens) {
    for (const e of idx.names.get(t) ?? []) add(e.item, NAME_PER_WORD * e.words)
    for (const e of idx.nearby.get(t) ?? []) add(e.item, NEARBY + NEARBY_EXTRA_WORD * (e.words - 1))
  }
  for (const [c, s] of scored) {
    if (c.district && placeDistricts.has(key(c.district))) scored.set(c, s + DISTRICT_BOOST)
  }
  const ranked = [...scored].sort((a, b) => b[1] - a[1] || a[0].id - b[0].id)

  // Pick & Drop: the branch for the address pieces plus the names resolved from them.
  const activeBranches = lists.pndBranches.filter(b => b.status === undefined || b.status === 'Active')
  const pndFor = (names: (string | undefined)[]): Destination['pnd'] => {
    const atoms = [...pieces, ...extra, ...names.filter((s): s is string => !!s)]
    if (atoms.length === 0 || activeBranches.length === 0) return undefined
    const m = deps.matchBranchForAddress(activeBranches, atoms)
    if (!m || m.score < PND_MIN_SCORE) return undefined
    // No `area`: the adapter would send it as city_area, and the matched token is often
    // only a district name.
    return { branch: m.branch.branch_name }
  }

  const provinceDistrictName = (d: string): string => {
    const k = key(d)
    for (const p of lists.provinces) for (const x of p.districts) if (key(x.name) === k) return x.name
    return titleCase(d)
  }
  const valley = (district: string | undefined) => isValleyDistrict(district)
  /** A district name as nepal-addresses spells it ("Kathmandu District" too), or undefined. */
  const knownDistrict = (name: string): string | undefined => {
    const k = key(name.replace(/\bdistrict\b/i, ' '))
    if (!k) return undefined
    for (const p of lists.provinces) for (const x of p.districts) if (key(x.name) === k) return x.name
    // nepal-addresses does not list every district; the courier's cities name the rest.
    for (const c of lists.hsnCities) if (c.district && key(c.district) === k) return titleCase(c.district)
    return undefined
  }
  const inDistrict = (c: HsnCityLite, district: string) => !!c.district && key(c.district) === key(district)

  const build = (o: { district?: string; municipality?: string; inValley: boolean; hsn?: Destination['hsn']; pndNames: (string | undefined)[] }): Destination => {
    const dest: Destination = { text: raw, inValley: hint?.inValley ?? o.inValley }
    if (o.district) dest.district = o.district
    if (o.municipality) dest.municipality = o.municipality
    const pnd = pndFor(o.pndNames)
    if (pnd) dest.pnd = pnd
    if (o.hsn) dest.hsn = o.hsn
    return dest
  }

  const hsnCandidate = (c: HsnCityLite, place: PlaceHit | undefined = bestPlace): Candidate => {
    const samePlace = place && (!c.district || key(c.district) === key(place.district))
    const district = samePlace ? place.district : c.district ? provinceDistrictName(c.district) : undefined
    const municipality = samePlace ? place.muni : undefined
    return {
      id: `hsn:${c.id}`,
      label: cityLabel({ town: titleCase(c.name), district, inValley: c.inValley }) ?? titleCase(c.name),
      dest: build({ district, municipality, inValley: c.inValley, hsn: { cityId: c.id, cityName: c.name }, pndNames: [c.name, municipality, district] }),
    }
  }
  const placeCandidate = (h: PlaceHit): Candidate => ({
    id: `place:${h.district}`,
    label: cityLabel({ town: h.muni, district: h.district }) ?? h.district,
    dest: build({ district: h.district, municipality: h.muni, inValley: valley(h.district), pndNames: [h.muni, h.district] }),
  })
  /** The destination inside one district: its best-ranked city when the text matched one, else the place. */
  const inDistrictCandidate = (district: string): Candidate => {
    const place = places.find(p => key(p.district) === key(district)) ?? { district, districtScore: 0, muniScore: 0 }
    const city = ranked.find(r => inDistrict(r[0], district))
    return city ? hsnCandidate(city[0], place) : placeCandidate(place)
  }
  const done = (c: Candidate, source: ResolvedCity['source'], offered: Candidate[]): Resolved => ({
    dest: c.dest, confident: true, candidates: offered,
    city: { label: c.label, ...(c.dest.district ? { district: c.dest.district } : {}), source },
  })

  // A pin in a known district decides: nothing is asked, whatever the text matched elsewhere.
  const pinDistrict = hint?.pinDistrict ? knownDistrict(hint.pinDistrict) : undefined
  if (pinDistrict) return done(inDistrictCandidate(pinDistrict), 'pin', [])

  // The pool that decides: cities when any city matched, otherwise places.
  const useCities = ranked.length > 0
  // Every city within the margin of the top one is in the same district: zones of one city.
  const oneDistrictTie = (): boolean => {
    const first = ranked[0][0].district
    if (!first) return false
    return ranked.filter(r => ranked[0][1] - r[1] < MARGIN).every(r => inDistrict(r[0], first))
  }
  const confident = useCities
    ? isConfident(ranked.map(r => r[1]), MARGIN) || oneDistrictTie()
    : isConfident(places.map(placeScore), PLACE_MARGIN)
  // One candidate per place as the customer reads it: the best-ranked of each label.
  const top = (): Candidate[] => {
    const out: Candidate[] = []
    const seen = new Set<string>()
    const n = Math.min(useCities ? ranked.length : places.length, MAX_CANDIDATE_SCAN)
    for (let i = 0; i < n && out.length < MAX_CANDIDATES; i++) {
      const c = useCities ? hsnCandidate(ranked[i][0]) : placeCandidate(places[i])
      if (seen.has(flat(c.label))) continue
      seen.add(flat(c.label))
      out.push(c)
    }
    return out
  }
  const candidates = confident ? [] : top()

  if (hint?.pick) {
    const pick = hint.pick
    let chosen: Candidate | undefined
    if (pick.startsWith('hsn:')) {
      const id = Number(pick.slice(4))
      const city = lists.hsnCities.find(c => c.id === id)
      if (city) chosen = hsnCandidate(city)
    } else if (pick.startsWith('place:')) {
      // Any real district, not only one the text named: the customer chose it from the list.
      const district = knownDistrict(pick.slice(6))
      if (district) chosen = inDistrictCandidate(district)
    }
    if (chosen) return done(chosen, 'pick', candidates)
  }

  if (confident) return done(useCities ? hsnCandidate(ranked[0][0]) : placeCandidate(places[0]), 'text', candidates)

  const dest = build({
    district: bestPlace?.district,
    municipality: bestPlace?.muni,
    inValley: valley(bestPlace?.district),
    pndNames: [bestPlace?.muni, bestPlace?.district],
  })
  return { dest, confident: false, candidates, city: null }
}
