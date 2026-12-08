import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { buildQuote, cityChoicesOf, quoteFilter, QUOTE_EXPRESS_ID, QUOTE_EXPRESS_CHARGE } from './quote.ts'
import { applyDeliveryRules, EXPRESS_FEE } from './rules.ts'
import { signQuote, verifyQuote } from './quote-token.ts'
import { quoteSecret, QUOTE_SECRET_LABEL } from './quote-secret.ts'
import { resolveAddressWith } from './resolve-address.ts'
import { normPnd, matchBranchForAddress } from '../pndBranchMatch.ts'
import { NEPAL_PROVINCES } from '../../data/nepal-addresses.ts'

const SECRET = 'test-secret'
const NOW = 1_800_000_000_000
const parcel = { weightKg: 0.5, lengthCm: 10, widthCm: 10, heightCm: 10, quantity: 1, codAmount: 600, subtotal: 600, shopId: null }
const rules = { subtotal: 600, deliveryMode: 'PAID', freeThreshold: 5000, items: [{ lineTotal: 600, freeDelivery: false }], subsidy: 0 }

const valleyDest = { text: 'Kalanki, Kathmandu', inValley: true, district: 'Kathmandu', pnd: { branch: 'FAKE VALLEY HUB' }, hsn: { cityId: 9001, cityName: 'FAKE-KALANKI' } }
const opt = (provider, id, charge, extra = {}) => ({ id, provider, providerLabel: provider, name: `${provider} ${id}`, charge, eta: null, estimated: false, ...extra })

function input(over = {}) {
  return {
    resolved: { dest: valleyDest, confident: true, candidates: [] },
    parcel, rules,
    expressAvailable: false,
    anyPartnerActive: true,
    storeAddress: 'FAKE store',
    itemsHash: 'HASH',
    secret: SECRET,
    now: NOW,
    ...over,
  }
}
function deps(answer = { options: [], errors: [] }) {
  const calls = []
  return {
    calls,
    quoteAll: async (dest, p, opts) => { calls.push({ dest, parcel: p, opts }); return answer },
    applyDeliveryRules,
    signQuote,
  }
}

test('quoteFilter asks each partner only when its part of the destination is there', () => {
  assert.deepEqual(quoteFilter(valleyDest), [])
  assert.deepEqual(quoteFilter({ text: 'x', inValley: false, hsn: { cityId: 1, cityName: 'A' } }).sort(), ['PATHAO', 'PICKNDROP'])
  assert.deepEqual(quoteFilter({ text: 'x', inValley: true }).sort(), ['HELLOSERVICE', 'PICKNDROP'])
  assert.deepEqual(quoteFilter({ text: 'x', inValley: false, pnd: { branch: 'B' } }).sort(), ['HELLOSERVICE', 'PATHAO'])
})

test('every option gets the rules-applied finalCharge and a token that verifies with the same payload', async () => {
  const d = deps({ options: [opt('HELLOSERVICE', 'HELLOSERVICE:door', 75), opt('PICKNDROP', 'pnd-1', 135), opt('PATHAO', 'pathao-1', 160)], errors: [] })
  const r = await buildQuote(input({ rules: { ...rules, subsidy: 20 } }), d)
  assert.equal(d.calls.length, 1)
  assert.deepEqual(d.calls[0].opts, { exclude: [] })
  assert.equal(d.calls[0].parcel, parcel)
  assert.deepEqual(r.options.map(o => [o.provider, o.charge, o.finalCharge]), [['HELLOSERVICE', 75, 55], ['PICKNDROP', 135, 115], ['PATHAO', 160, 140]])
  for (const o of r.options) {
    const v = verifyQuote(o.token, SECRET, NOW)
    assert.equal(v.ok, true)
    assert.deepEqual(v.payload, {
      provider: o.provider, optionId: o.id, name: o.name, charge: o.charge, finalCharge: o.finalCharge,
      dest: valleyDest, itemsHash: 'HASH', exp: NOW + 30 * 60 * 1000,
    })
    assert.equal(o.free, false)
  }
  assert.deepEqual(r.resolved, valleyDest)
  assert.deepEqual(r.needsArea, [])
  assert.deepEqual(r.errors, [])
})

test('options are sorted by what the customer pays, then by the partner charge', async () => {
  // Over the threshold every option is free: the partner charge breaks the tie.
  const d = deps({ options: [opt('PATHAO', 'b', 160), opt('PICKNDROP', 'a', 135), opt('HELLOSERVICE', 'c', 75)], errors: [] })
  const r = await buildQuote(input({ rules: { ...rules, subtotal: 6000, items: [{ lineTotal: 6000, freeDelivery: false }] } }), d)
  assert.deepEqual(r.options.map(o => [o.charge, o.finalCharge, o.free]), [[75, 0, true], [135, 0, true], [160, 0, true]])
})

test('no confident match and no candidates: no partner is asked, only the coverage fallback is offered', async () => {
  const dest = { text: 'ghar ko najik', inValley: false }
  const d = deps({ options: [opt('PATHAO', 'x', 1)], errors: [] })
  const r = await buildQuote(input({ resolved: { dest, confident: false, candidates: [] } }), d)
  assert.equal(d.calls.length, 0)
  assert.deepEqual(r.needsArea, [])
  assert.deepEqual(r.options.map(o => [o.provider, o.id, o.charge, o.finalCharge]), [['COURIER', 'fallback-courier', 250, 250]])
  assert.equal(verifyQuote(r.options[0].token, SECRET, NOW).payload.provider, 'COURIER')

  const off = await buildQuote(input({ resolved: { dest, confident: false, candidates: [] }, anyPartnerActive: false }), deps())
  assert.deepEqual(off.options.map(o => [o.provider, o.id, o.charge]), [['STORE_PICKUP', 'store-pickup', 50]])
  assert.deepEqual(off.options[0].meta, { address: 'FAKE store' })

  // The page is told, so it asks for the city or a pin instead of choosing Rs 250 for the customer.
  assert.equal(r.unresolved, true)
  assert.equal(off.unresolved, false) // no partner on: the address changes nothing
  assert.equal((await buildQuote(input(), deps({ options: [], errors: [] }))).unresolved, false)
})

test('several areas matched and none picked: the area choices are returned and the courier fallback is not chosen for the customer', async () => {
  const vague = { text: 'Balaju chowk', inValley: false }
  const candidates = [{ id: 'hsn:1', label: 'BALAJU' }, { id: 'hsn:2', label: 'CHOWK' }]
  const d = deps({ options: [opt('PICKNDROP', 'x', 1)], errors: [] })
  const r = await buildQuote(input({ resolved: { dest: vague, confident: false, candidates } }), d)
  assert.equal(d.calls.length, 0)
  assert.equal(r.unresolved, true)
  assert.deepEqual(r.needsArea, candidates)
  assert.deepEqual(r.options.map(o => o.provider), ['COURIER'])
})

test('not confident and no candidates, but a matched branch or a pin in the valley: those partners are still asked', async () => {
  // "Baneshwor, near Everest hotel" with no city list: no place matched, the branch did.
  const branch = { text: 'FAKE area', inValley: false, pnd: { branch: 'FAKE VALLEY HUB' } }
  const d = deps({ options: [opt('PICKNDROP', 'pnd-1', 100)], errors: [] })
  const r = await buildQuote(input({ resolved: { dest: branch, confident: false, candidates: [] } }), d)
  assert.deepEqual(d.calls[0].opts.exclude.sort(), ['HELLOSERVICE', 'PATHAO'])
  assert.deepEqual(r.options.map(o => [o.provider, o.charge]), [['PICKNDROP', 100]])
  assert.equal(r.unresolved, false)

  const pinned = { text: 'ghar ko najik', inValley: true, lat: 27.7, lng: 85.3 }
  const d2 = deps({ options: [opt('PATHAO', 'pathao-1', 160)], errors: [] })
  const r2 = await buildQuote(input({ resolved: { dest: pinned, confident: false, candidates: [] } }), d2)
  assert.deepEqual(d2.calls[0].opts.exclude.sort(), ['HELLOSERVICE', 'PICKNDROP'])
  assert.deepEqual(r2.options.map(o => o.provider), ['PATHAO'])
})

test('branch list unavailable: Pick & Drop is still asked for a known place, never for an unknown one', async () => {
  const known = { text: 'FAKE tole, Kaski', inValley: false, district: 'Kaski' }
  const d = deps({ options: [opt('PICKNDROP', 'pnd-fallback', 150, { estimated: true })], errors: [] })
  const r = await buildQuote(input({ resolved: { dest: known, confident: true, candidates: [] }, pndBranchesUnavailable: true }), d)
  assert.deepEqual(d.calls[0].opts.exclude.sort(), ['HELLOSERVICE', 'PATHAO'])
  assert.deepEqual(r.options.map(o => o.provider), ['PICKNDROP'])

  // With the list readable, no branch means Pick & Drop does not go there.
  const d2 = deps()
  await buildQuote(input({ resolved: { dest: known, confident: true, candidates: [] } }), d2)
  assert.deepEqual(d2.calls[0].opts.exclude.sort(), ['HELLOSERVICE', 'PATHAO', 'PICKNDROP'])

  const unknown = { text: 'ghar ko najik', inValley: false }
  const d3 = deps({ options: [opt('PICKNDROP', 'x', 1)], errors: [] })
  const r3 = await buildQuote(input({ resolved: { dest: unknown, confident: false, candidates: [] }, pndBranchesUnavailable: true }), d3)
  assert.equal(d3.calls.length, 0)
  assert.equal(r3.unresolved, true)
})

test('partners that answer nothing for a resolved address: the same fallback, and their errors pass through', async () => {
  const d = deps({ options: [], errors: ['Pick & Drop: boom'] })
  const r = await buildQuote(input(), d)
  assert.deepEqual(r.options.map(o => o.provider), ['COURIER'])
  assert.deepEqual(r.errors, ['Pick & Drop: boom'])
})

test('not confident with candidates: partners are still asked with what is known, and the candidates are returned', async () => {
  const dest = { text: 'Kalimati', inValley: true, district: 'Kathmandu' }
  const candidates = [{ id: 'hsn:1', label: 'A', dest: { ...dest, hsn: { cityId: 1, cityName: 'A' } } }]
  const d = deps({ options: [opt('PATHAO', 'pathao-1', 160)], errors: [] })
  const r = await buildQuote(input({ resolved: { dest, confident: false, candidates } }), d)
  assert.deepEqual(d.calls[0].opts.exclude.sort(), ['HELLOSERVICE', 'PICKNDROP'])
  assert.deepEqual(r.needsArea, candidates)
  assert.deepEqual(r.options.map(o => o.provider), ['PATHAO'])
})

test('Express: offered beside the first Pick & Drop option when available, at the flat fee', async () => {
  const pnd = opt('PICKNDROP', 'pnd-1', 135, { meta: { branch: 'FAKE VALLEY HUB', estimated: true } })
  const d = deps({ options: [pnd, opt('PATHAO', 'pathao-1', 160)], errors: [] })
  const r = await buildQuote(input({ expressAvailable: true, rules: { ...rules, subsidy: 20 } }), d)
  const ex = r.options.find(o => o.id === QUOTE_EXPRESS_ID)
  assert.ok(ex)
  assert.equal(ex.provider, 'PICKNDROP')
  assert.equal(ex.charge, 150)
  assert.equal(ex.finalCharge, 130)   // the browser takes the subsidy off Express too (Task 10)
  assert.equal(ex.estimated, false)
  assert.equal(ex.eta, 'Same day')
  assert.equal(QUOTE_EXPRESS_CHARGE, EXPRESS_FEE)
  assert.deepEqual(ex.meta, { branch: 'FAKE VALLEY HUB', express: true })
  assert.equal(verifyQuote(ex.token, SECRET, NOW).payload.optionId, QUOTE_EXPRESS_ID)

  // Over the threshold the ordinary options are free but Express is still paid.
  const rich = await buildQuote(input({ expressAvailable: true, rules: { ...rules, subtotal: 6000, items: [{ lineTotal: 6000, freeDelivery: false }] } }), deps({ options: [pnd], errors: [] }))
  assert.deepEqual(rich.options.map(o => [o.id, o.finalCharge]), [['pnd-1', 0], [QUOTE_EXPRESS_ID, 150]])
})

test('Express is not offered when unavailable, without a Pick & Drop option, or in FREE mode', async () => {
  const pnd = opt('PICKNDROP', 'pnd-1', 135)
  const ids = async (over, options) => (await buildQuote(input(over), deps({ options, errors: [] }))).options.map(o => o.id)
  assert.deepEqual(await ids({ expressAvailable: false }, [pnd]), ['pnd-1'])
  assert.deepEqual(await ids({ expressAvailable: true }, [opt('PATHAO', 'pathao-1', 160)]), ['pathao-1'])
  assert.deepEqual(await ids({ expressAvailable: true, rules: { ...rules, deliveryMode: 'FREE' } }, [pnd]), ['pnd-1'])
})

test('quoteSecret is HMAC-SHA256(JWT_SECRET, "delivery-quote") in hex, never the session secret itself', () => {
  const want = createHmac('sha256', 'abc').update('delivery-quote').digest('hex')
  assert.equal(QUOTE_SECRET_LABEL, 'delivery-quote')
  assert.equal(quoteSecret({ JWT_SECRET: 'abc' }), want)
  assert.notEqual(quoteSecret({ JWT_SECRET: 'abc' }), 'abc')
  assert.match(quoteSecret({ JWT_SECRET: 'abc' }), /^[0-9a-f]{64}$/)
  // Same development fallback as src/lib/auth.ts; production without a secret fails loudly.
  assert.equal(quoteSecret({ NODE_ENV: 'development' }),
    createHmac('sha256', 'development-only-secret-not-for-production').update('delivery-quote').digest('hex'))
  assert.throws(() => quoteSecret({ NODE_ENV: 'production' }), /JWT_SECRET is not set/)
})

// The addresses scripts/vendor/checkout-characterization.mjs --quote sends, against the two
// cities it seeds (the fake's FAKE-KALANKI and FAKE-POKHARA; the server gives them no district)
// and the fake's branches.
const branches = JSON.parse(readFileSync(new URL('../../../scripts/vendor/fixtures/courier/pnd-branches.json', import.meta.url), 'utf8')).message.data.branches
const fakeCities = [
  { id: 9001, name: 'FAKE-KALANKI', nearbyLocations: 'FAKE CHOWK, FAKE BUSPARK', inValley: true, district: null },
  { id: 9002, name: 'FAKE-POKHARA', nearbyLocations: null, inValley: false, district: null },
]
const resolveFake = text => resolveAddressWith({ provinces: NEPAL_PROVINCES, pndBranches: branches, hsnCities: fakeCities }, text, undefined, { normPnd, matchBranchForAddress })

test('the characterization addresses resolve as the record expects', () => {
  const valley = resolveFake('Fake Kalanki, Kathmandu')
  assert.equal(valley.confident, true)
  assert.deepEqual(valley.dest.hsn, { cityId: 9001, cityName: 'FAKE-KALANKI' })
  assert.deepEqual(valley.dest.pnd, { branch: 'FAKE VALLEY HUB' })
  assert.equal(valley.dest.inValley, true)
  assert.deepEqual(quoteFilter(valley.dest), [])

  const outside = resolveFake('Fake Pokhara, Lakeside, Kaski')
  assert.equal(outside.confident, true)
  assert.deepEqual(outside.dest.hsn, { cityId: 9002, cityName: 'FAKE-POKHARA' })
  assert.deepEqual(outside.dest.pnd, { branch: 'FAKE LAKESIDE' })
  assert.equal(outside.dest.inValley, false)
  assert.deepEqual(quoteFilter(outside.dest), ['PATHAO'])

  const nonsense = resolveFake('ghar ko najik')
  assert.equal(nonsense.confident, false)
  assert.deepEqual(nonsense.candidates, [])
})

// ── The city in the answer (owner's additions of 2026-12-08) ────────────────────────────────────

test('the answer carries the city; a text or pin answer has no choices, a pick keeps them', async () => {
  const text = await buildQuote(input({ resolved: { dest: valleyDest, confident: true, candidates: [], city: { label: 'Kathmandu', district: 'Kathmandu', source: 'text' } } }), deps())
  assert.deepEqual(text.city, { label: 'Kathmandu', district: 'Kathmandu', source: 'text' })
  assert.deepEqual(text.needsArea, [])

  const candidates = [{ id: 'hsn:1', label: 'Kathmandu', dest: valleyDest }, { id: 'hsn:3', label: 'Fake Bazar, Kaski', dest: valleyDest }]
  const d = deps({ options: [opt('PICKNDROP', 'pnd-1', 135)], errors: [] })
  const picked = await buildQuote(input({ resolved: { dest: valleyDest, confident: true, candidates, city: { label: 'Kathmandu', district: 'Kathmandu', source: 'pick' } } }), d)
  assert.deepEqual(picked.needsArea, candidates)
  assert.equal(picked.city.source, 'pick')
  assert.equal(picked.unresolved, false) // unresolved keeps its meaning: the pick is quoted
  assert.equal(d.calls.length, 1)
  assert.deepEqual(picked.options.map(o => o.provider), ['PICKNDROP'])

  // Undecided: no city, the choices are there.
  const open = await buildQuote(input({ resolved: { dest: { text: 'Fake chowk', inValley: false }, confident: false, candidates, city: null } }), deps())
  assert.equal(open.city, null)
  assert.deepEqual(open.needsArea, candidates)
  assert.equal(open.unresolved, true)
  // A resolver answer without the field.
  assert.equal((await buildQuote(input(), deps())).city, null)

  assert.deepEqual(cityChoicesOf({ confident: true, candidates, city: { label: 'Lalitpur', source: 'pin' } }), [])
  assert.deepEqual(cityChoicesOf({ confident: true, candidates, city: { label: 'Kathmandu', source: 'pick' } }), candidates)
  assert.deepEqual(cityChoicesOf({ confident: false, candidates, city: null }), candidates)
})

test('with the resolver: "Fake chowk" asks, the pick is quoted and the choices stay', async () => {
  const cities = [
    { id: 1, name: 'FAKE NORTH', nearbyLocations: 'FAKE CHOWK', inValley: true, district: 'KATHMANDU' },
    { id: 3, name: 'FAKE BAZAR', nearbyLocations: 'FAKE CHOWK', inValley: false, district: 'KASKI' },
  ]
  const resolve = hint => resolveAddressWith({ provinces: NEPAL_PROVINCES, pndBranches: branches, hsnCities: cities }, 'Fake chowk', hint, { normPnd, matchBranchForAddress })
  const asked = await buildQuote(input({ resolved: resolve() }), deps())
  assert.deepEqual(asked.needsArea.map(c => c.label), ['Kathmandu', 'Fake Bazar, Kaski'])
  assert.equal(asked.city, null)

  const d = deps({ options: [opt('HELLOSERVICE', 'HELLOSERVICE:door', 75)], errors: [] })
  const picked = await buildQuote(input({ resolved: resolve({ pick: asked.needsArea[0].id }) }), d)
  assert.deepEqual(picked.needsArea.map(c => c.label), ['Kathmandu', 'Fake Bazar, Kaski'])
  assert.deepEqual(picked.city, { label: 'Kathmandu', district: 'Kathmandu', source: 'pick' })
  assert.deepEqual(picked.resolved.hsn, { cityId: 1, cityName: 'FAKE NORTH' })
  assert.equal(d.calls.length, 1)
})
