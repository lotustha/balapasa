// The invented Daraz catalog a vendor shop's fixture run reads. These tests keep the cases it was
// written for from being edited away: its id range, the two "Base : X" items, the two-SKU item and
// the description a seller could paste a script into.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mapShop } from './catalog-rules.mjs'

const read = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
const fixture = read('vendor-catalog.json')
const NOW = new Date('2026-12-01T00:00:00Z')
const vendorShop = { isHouse: false, catalogSync: true, pricePercent: 0 }

test('the vendor fixture is twelve products in the 99100 range, none shared with the house fixture', () => {
  assert.equal(fixture.products.length, 12)
  const ids = fixture.products.flatMap(p => [p.item_id, ...p.skus.map(s => s.SkuId)]).map(String)
  assert.ok(ids.every(id => /^99100\d{5}$/.test(id)), ids.join(' '))
  assert.equal(new Set(ids).size, ids.length)
  const house = read('catalog-raw.json').products.flatMap(p => [p.item_id, ...p.skus.map(s => s.SkuId)]).map(String)
  assert.deepEqual(ids.filter(id => house.includes(id)), [])
})

test('every category the vendor fixture uses has a path, so a fixture run never asks Daraz for the tree', () => {
  for (const p of fixture.products) assert.ok(Array.isArray(fixture.categoryPaths[p.primary_category]), `no path for ${p.primary_category}`)
})

test('for a vendor shop every item is one product, and "Base : A" and "Base : B" stay two', () => {
  const mapped = mapShop(fixture.products, vendorShop, NOW)
  assert.equal(mapped.length, 12)
  const mugs = mapped.filter(m => m.name.startsWith('Travel Mug : '))
  assert.deepEqual(mugs.map(m => m.sku), ['DZ-9910000004', 'DZ-9910000005'])
  assert.ok(mugs.every(m => m.variants.length === 0))
  // The same catalog read the way the house shop is read would merge them: the fixture really has a family.
  assert.equal(mapShop(fixture.products, { ...vendorShop, isHouse: true }, NOW).length, 11)
})

test('one item of the vendor fixture has two SKUs, which become two variants', () => {
  const twoSku = fixture.products.filter(p => p.skus.length === 2)
  assert.equal(twoSku.length, 1)
  const mapped = mapShop(fixture.products, vendorShop, NOW).find(m => m.sku === `DZ-${twoSku[0].item_id}`)
  assert.equal(mapped.variants.length, 2)
})

test('one description of the vendor fixture carries a script and an onclick', () => {
  const nasty = fixture.products.filter(p => /<script/i.test(p.attributes.description) && /onclick=/i.test(p.attributes.description))
  assert.equal(nasty.length, 1)
})
