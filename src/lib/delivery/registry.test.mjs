import { test } from 'node:test'
import assert from 'node:assert/strict'
// registry.ts re-exports quoteAllWith from quote-all.ts; the pure file is imported
// directly because node cannot resolve registry.ts's extensionless relative import.
import { quoteAllWith } from './quote-all.ts'

const dest = { text: 'x', inValley: true }
const parcel = { weightKg: 1, lengthCm: 1, widthCm: 1, heightCm: 1, quantity: 1, codAmount: 0, subtotal: 0 }

const opt = (provider, charge) => ({
  id: `${provider}-${charge}`, provider, providerLabel: provider, name: 'n', charge, eta: null, estimated: false,
})
function stub(key, { active = true, options = [], throws, delayMs = 0, error } = {}) {
  const calls = { quote: 0 }
  return {
    key, label: key, calls,
    isActive: async () => active,
    quote: async () => {
      calls.quote++
      if (delayMs) await new Promise(r => setTimeout(r, delayMs))
      if (throws) throw new Error(throws)
      return { options, error }
    },
  }
}

test('inactive provider is not asked', async () => {
  const off = stub('PATHAO', { active: false, options: [opt('PATHAO', 1)] })
  const on = stub('PICKNDROP', { options: [opt('PICKNDROP', 5)] })
  const r = await quoteAllWith([off, on], dest, parcel)
  assert.equal(off.calls.quote, 0)
  assert.deepEqual(r.options.map(o => o.provider), ['PICKNDROP'])
  assert.deepEqual(r.errors, [])
})

test('a throwing provider is reported and the others still return', async () => {
  const bad = stub('PATHAO', { throws: 'boom' })
  const good = stub('PICKNDROP', { options: [opt('PICKNDROP', 5)] })
  const r = await quoteAllWith([bad, good], dest, parcel)
  assert.deepEqual(r.errors, ['PATHAO: boom'])
  assert.equal(r.options.length, 1)
})

test('a provider-reported error string is passed through with its label', async () => {
  const p = stub('HELLOSERVICE', { options: [], error: 'no city' })
  const r = await quoteAllWith([p], dest, parcel)
  assert.deepEqual(r.errors, ['HELLOSERVICE: no city'])
})

test('a provider slower than timeoutMs is reported as timed out', async () => {
  const slow = stub('PATHAO', { delayMs: 200, options: [opt('PATHAO', 1)] })
  const fast = stub('PICKNDROP', { options: [opt('PICKNDROP', 5)] })
  const r = await quoteAllWith([slow, fast], dest, parcel, { timeoutMs: 30 })
  assert.deepEqual(r.errors, ['PATHAO: timed out'])
  assert.deepEqual(r.options.map(o => o.provider), ['PICKNDROP'])
})

test('default timeout lets a moderately slow provider finish', async () => {
  const p = stub('PATHAO', { delayMs: 50, options: [opt('PATHAO', 1)] })
  const r = await quoteAllWith([p], dest, parcel)
  assert.equal(r.options.length, 1)
  assert.deepEqual(r.errors, [])
})

test('exclude drops a provider without asking it; only keeps just those', async () => {
  const hs = stub('HELLOSERVICE', { options: [opt('HELLOSERVICE', 1)] })
  const pnd = stub('PICKNDROP', { options: [opt('PICKNDROP', 5)] })
  const r = await quoteAllWith([hs, pnd], dest, parcel, { exclude: ['HELLOSERVICE'] })
  assert.equal(hs.calls.quote, 0)
  assert.deepEqual(r.options.map(o => o.provider), ['PICKNDROP'])
  const r2 = await quoteAllWith([hs, pnd], dest, parcel, { only: ['HELLOSERVICE'] })
  assert.deepEqual(r2.options.map(o => o.provider), ['HELLOSERVICE'])
})

test('isActive is asked with the parcel\'s shop: a vendor account that is on is quoted while the house account is off', async () => {
  const seen = []
  // On only for the vendor shop's own account, off for the house account.
  const p = {
    ...stub('PICKNDROP', { options: [opt('PICKNDROP', 5)] }),
    isActive: async ctx => { seen.push(ctx); return ctx?.shopId === 'shop-1' },
  }
  const vendor = await quoteAllWith([p], dest, { ...parcel, shopId: 'shop-1' })
  assert.deepEqual(vendor.options.map(o => o.provider), ['PICKNDROP'])
  const house = await quoteAllWith([p], dest, { ...parcel, shopId: null })
  assert.deepEqual(house.options, [])
  const noShop = await quoteAllWith([p], dest, parcel)
  assert.deepEqual(noShop.options, [])
  assert.deepEqual(seen, [{ shopId: 'shop-1' }, { shopId: null }, { shopId: null }])
  assert.equal(p.calls.quote, 1)
})

test('options are sorted by charge ascending across providers', async () => {
  const a = stub('PATHAO', { options: [opt('PATHAO', 300), opt('PATHAO', 100)] })
  const b = stub('PICKNDROP', { options: [opt('PICKNDROP', 200)] })
  const r = await quoteAllWith([a, b], dest, parcel)
  assert.deepEqual(r.options.map(o => o.charge), [100, 200, 300])
})
