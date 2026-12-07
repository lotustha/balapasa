import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pndRateCacheKey, pndBranchCacheKey, fallbackPndOption, livePndOption, legacyPndOption } from './pickndrop-rates.ts'

const input = { pickup: 'Kathmandu Valley', destinationBranch: 'FAKE VALLEY HUB', cityArea: 'Baneshwor', location: 'Sitapaila', lengthCm: 10, widthCm: 10, heightCm: 10, weightKg: 1 }

test('the rate cache key includes the base URL, so a demo-server rate never answers for production', () => {
  const demo = pndRateCacheKey(input, 'http://demo.example.test')
  const prod = pndRateCacheKey(input, 'http://prod.example.test')
  assert.notEqual(demo, prod)
  assert.equal(demo, pndRateCacheKey({ ...input }, 'http://demo.example.test'))
  assert.ok(demo.includes('http://demo.example.test'))
})

test('the rate cache key still separates parcels, branches and areas', () => {
  const base = pndRateCacheKey(input, 'u')
  assert.notEqual(base, pndRateCacheKey({ ...input, weightKg: 2 }, 'u'))
  assert.notEqual(base, pndRateCacheKey({ ...input, lengthCm: 30 }, 'u'))
  assert.notEqual(base, pndRateCacheKey({ ...input, destinationBranch: 'FAKE LAKESIDE' }, 'u'))
  assert.notEqual(base, pndRateCacheKey({ ...input, cityArea: 'Lakeside' }, 'u'))
  assert.notEqual(base, pndRateCacheKey({ ...input, location: undefined }, 'u'))
})

test('the rate cache key includes the account, so one shop is never served another account\'s rate', () => {
  const house = pndRateCacheKey(input, 'u', 'house')
  const shop = pndRateCacheKey(input, 'u', 'shop_1')
  assert.notEqual(house, shop)
  assert.notEqual(shop, pndRateCacheKey(input, 'u', 'shop_2'))
  assert.equal(house, pndRateCacheKey(input, 'u'))   // two arguments = the house account
})

test('the branch cache key separates accounts and servers', () => {
  assert.notEqual(pndBranchCacheKey('house', 'u'), pndBranchCacheKey('shop_1', 'u'))
  assert.notEqual(pndBranchCacheKey('house', 'u'), pndBranchCacheKey('house', 'v'))
  assert.equal(pndBranchCacheKey('shop_1', 'u'), pndBranchCacheKey('shop_1', 'u'))
})

test('the fallback table option is marked estimated, with the table price for the city', () => {
  const far = fallbackPndOption('Humla')
  assert.equal(far.estimated, true)
  assert.equal(far.charge, 250)
  assert.equal(far.charge_after_discount, 250)
  assert.equal(far.zone, 'FAR')
  assert.equal(far.dropoff_eta, 259200)
  assert.deepEqual(far.meta, { destinationBranch: 'KATHMANDU VALLEY', surgePrice: 0, basePrice: 250 })
  assert.equal(far.id, 'pnd-standard-far')

  const valley = fallbackPndOption('Kathmandu')
  assert.equal(valley.estimated, true)
  assert.equal(valley.charge, 100)
  assert.equal(valley.dropoff_eta, 28800)

  const mid = fallbackPndOption('Pokhara')
  assert.equal(mid.charge, 200)
  assert.equal(mid.meta.destinationBranch, 'POKHARA')
})

test('a live rate option is not estimated', () => {
  const o = livePndOption({ branchName: 'FAKE VALLEY HUB', branchAreas: ['Baneshwor'], toCity: 'Kathmandu', charge: 135, surge: 20 })
  assert.equal(o.estimated, false)
  assert.equal(o.charge, 135)
  assert.equal(o.zone, 'FAKE VALLEY HUB')
  assert.equal(o.id, 'pnd-standard-fakevalleyhub')
  assert.equal(o.dropoff_eta, 28800)
  assert.deepEqual(o.meta, { destinationBranch: 'FAKE VALLEY HUB', surgePrice: 20, basePrice: 135 })
})

test('the old assign-delivery shape carries estimated in meta only for a fallback option', () => {
  const live = legacyPndOption(livePndOption({ branchName: 'B', branchAreas: [], toCity: 'Kathmandu', charge: 135, surge: 0 }))
  assert.equal('estimated' in live, false)
  assert.equal('estimated' in live.meta, false)
  const fb = legacyPndOption(fallbackPndOption('Humla'))
  assert.equal('estimated' in fb, false)
  assert.equal(fb.meta.estimated, true)
})
