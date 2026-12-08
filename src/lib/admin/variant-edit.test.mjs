import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planVariantWrites, seedVariants, regenerateVariants, sameOptions, sameOptionList, countDroppedVariants } from './variant-edit.ts'

const row = (over = {}) => ({ title: 'Red', sku: '', price: 100, stock: 1, image: null, options: { Color: 'Red' }, ...over })

test('an incoming variant with a saved id updates that row', () => {
  const plan = planVariantWrites(
    [{ id: 'v1', sku: 'A-1', isActive: true }],
    [row({ id: 'v1', sku: 'A-1-NEW' })],
  )
  assert.equal(plan.update.length, 1)
  assert.equal(plan.update[0].id, 'v1')
  assert.equal(plan.update[0].sku, 'A-1-NEW')
  assert.deepEqual(plan.create, [])
  assert.deepEqual(plan.deleteIds, [])
})

test('an incoming variant without an id is matched by its sku', () => {
  const plan = planVariantWrites(
    [{ id: 'v1', sku: 'A-1', isActive: true }],
    [row({ sku: 'A-1' })],
  )
  assert.equal(plan.update.length, 1)
  assert.equal(plan.update[0].id, 'v1')
  assert.deepEqual(plan.create, [])
  assert.deepEqual(plan.deleteIds, [])
})

test('an empty sku matches nothing', () => {
  const plan = planVariantWrites(
    [{ id: 'v1', sku: '', isActive: true }, { id: 'v2', sku: null, isActive: true }],
    [row({ sku: '' }), row({ sku: null })],
  )
  assert.equal(plan.update.length, 0)
  assert.equal(plan.create.length, 2)
  assert.deepEqual(plan.deleteIds.sort(), ['v1', 'v2'])
})

test('an active saved row the admin removed is deleted', () => {
  const plan = planVariantWrites(
    [{ id: 'v1', sku: 'A-1', isActive: true }, { id: 'v2', sku: 'A-2', isActive: true }],
    [row({ id: 'v1' })],
  )
  assert.deepEqual(plan.deleteIds, ['v2'])
})

test('an inactive saved row that is not sent is left alone', () => {
  const plan = planVariantWrites(
    [{ id: 'v1', sku: 'A-1', isActive: true }, { id: 'v2', sku: 'A-2', isActive: false }],
    [row({ id: 'v1' })],
  )
  assert.deepEqual(plan.deleteIds, [])
  assert.equal(plan.update.length, 1)
})

test('empty incoming deletes every active row and keeps inactive ones', () => {
  const plan = planVariantWrites(
    [{ id: 'v1', sku: 'A-1', isActive: true }, { id: 'v2', sku: 'A-2', isActive: false }],
    [],
  )
  assert.deepEqual(plan.deleteIds, ['v1'])
  assert.deepEqual(plan.update, [])
  assert.deepEqual(plan.create, [])
})

test('a new row is created without any id', () => {
  const plan = planVariantWrites([{ id: 'v1', sku: 'A-1', isActive: true }], [row({ id: 'v1' }), row({ sku: 'B-1', title: 'Blue' })])
  assert.equal(plan.create.length, 1)
  assert.equal(plan.create[0].title, 'Blue')
  assert.equal('id' in plan.create[0], false)
})

test('an id that is not one of this product\'s rows falls back to the sku, else becomes a create', () => {
  const plan = planVariantWrites(
    [{ id: 'v1', sku: 'A-1', isActive: true }],
    [row({ id: 'other-product-row', sku: 'A-1' }), row({ id: 'stale', sku: 'Z-9', title: 'Blue' })],
  )
  assert.equal(plan.update.length, 1)
  assert.equal(plan.update[0].id, 'v1')
  assert.equal(plan.create.length, 1)
  assert.equal('id' in plan.create[0], false)
  assert.equal(plan.create[0].sku, 'Z-9')
})

test('one saved row is updated at most once, by id or by sku', () => {
  const plan = planVariantWrites(
    [{ id: 'v1', sku: 'A-1', isActive: true }],
    [row({ id: 'v1', title: 'first' }), row({ id: 'v1', title: 'second' }), row({ sku: 'A-1', title: 'third' })],
  )
  assert.equal(plan.update.length, 1)
  assert.equal(plan.update[0].title, 'first')
  assert.equal(plan.create.length, 2)
})

test('a match by id wins over an earlier match by sku for the same row', () => {
  const plan = planVariantWrites(
    [{ id: 'v1', sku: 'A-1', isActive: true }, { id: 'v2', sku: 'A-2', isActive: true }],
    [row({ sku: 'A-1', title: 'by sku' }), row({ id: 'v1', sku: 'A-1', title: 'by id' })],
  )
  assert.equal(plan.update.length, 1)
  assert.equal(plan.update[0].id, 'v1')
  assert.equal(plan.update[0].title, 'by id')
  assert.equal(plan.create.length, 1)
  assert.deepEqual(plan.deleteIds, ['v2'])
})

test('a saved variant titled "Option 1" is seeded once, as saved', () => {
  const seeded = seedVariants(
    [{ name: 'Variant', values: ['10 PC SET'], position: 0 }],
    [{ id: 'v1', title: 'Option 1', sku: 'DZ-1-1', price: null, stock: 4, image: 'https://x/1.jpg', options: { Variant: '10 PC SET' }, isActive: true }],
  )
  assert.equal(seeded.variants.length, 1)
  assert.deepEqual(seeded.variants[0], {
    id: 'v1', title: 'Option 1', sku: 'DZ-1-1', price: '', stock: '4', image: 'https://x/1.jpg',
    options: { Variant: '10 PC SET' }, isActive: true,
  })
  assert.deepEqual(seeded.options, [{ name: 'Variant', values: ['10 PC SET'] }])
})

test('seeding sorts options by position and variants by creation time, and keeps inactive rows', () => {
  const seeded = seedVariants(
    [{ name: 'Size', values: ['S', 'M'], position: 1 }, { name: 'Color', values: ['Red'], position: 0 }],
    [
      { id: 'b', title: 'Red / M', sku: null, price: 120, stock: 0, image: null, options: { Color: 'Red', Size: 'M' }, isActive: false, createdAt: '2026-01-02T00:00:00Z' },
      { id: 'a', title: 'Red / S', sku: 'S1', price: 100, stock: 2, image: null, options: { Color: 'Red', Size: 'S' }, isActive: true, createdAt: '2026-01-01T00:00:00Z' },
    ],
  )
  assert.deepEqual(seeded.options.map(o => o.name), ['Color', 'Size'])
  assert.deepEqual(seeded.variants.map(v => v.id), ['a', 'b'])
  assert.equal(seeded.variants[1].isActive, false)
  assert.equal(seeded.variants[1].price, '120')
  assert.equal(seeded.variants[1].sku, '')
  assert.equal(seeded.variants[1].image, '')
})

test('saved variants with no saved options get options built from their own values', () => {
  const seeded = seedVariants([], [
    { id: 'a', title: 'Black', sku: null, price: null, stock: 1, image: null, options: { Color: 'Black' } },
    { id: 'b', title: 'Green', sku: null, price: null, stock: 1, image: null, options: { Color: 'Green' } },
  ])
  assert.deepEqual(seeded.options, [{ name: 'Color', values: ['Black', 'Green'] }])
  assert.equal(seeded.optionsDerived, true)
  assert.equal(seeded.variants[0].isActive, true)
})

test('saved option rows are not marked as derived', () => {
  const seeded = seedVariants([{ name: 'Color', values: ['Black'], position: 0 }], [
    { id: 'a', title: 'Black', sku: null, price: null, stock: 1, image: null, options: { Color: 'Black' } },
  ])
  assert.equal(seeded.optionsDerived, false)
})

test('nothing saved seeds nothing', () => {
  assert.deepEqual(seedVariants(undefined, undefined), { options: [], variants: [], optionsDerived: false })
})

test('option lists compare by name, values and order', () => {
  assert.equal(sameOptionList([{ name: 'C', values: ['a', 'b'] }], [{ name: 'C', values: ['a', 'b'] }]), true)
  assert.equal(sameOptionList([{ name: 'C', values: ['a', 'b'] }], [{ name: 'C', values: ['b', 'a'] }]), false)
  assert.equal(sameOptionList([{ name: 'C', values: ['a'] }], []), false)
})

test('options maps compare without regard to key order', () => {
  assert.equal(sameOptions({ a: '1', b: '2' }, { b: '2', a: '1' }), true)
  assert.equal(sameOptions({ a: '1' }, { a: '1', b: '2' }), false)
  assert.equal(sameOptions({ a: '1' }, { a: '2' }), false)
})

const fresh = (title, options, i) => ({ title, options, sku: `NEW-${i}`, price: '', stock: '0', image: '' })

test('regenerating keeps a saved row matched by its options map, with its id, title, picture and hidden flag', () => {
  const previous = [
    { id: 'v1', title: 'Option 1', options: { Variant: '10 PC SET' }, sku: 'DZ-1-1', price: '99', stock: '3', image: 'p.jpg', isActive: false },
  ]
  const next = regenerateVariants([{ name: 'Variant', values: ['10 PC SET', '20 PC SET'] }], previous, fresh)
  assert.equal(next.length, 2)
  assert.deepEqual(next[0], previous[0])
  assert.equal(next[1].id, undefined)
  assert.equal(next[1].title, '20 PC SET')
})

test('regenerating matches by title when the options map changed, and takes the new map', () => {
  const previous = [{ id: 'v1', title: 'Red', options: { Colour: 'Red' }, sku: 'S1', price: '', stock: '1', image: 'r.jpg', isActive: true }]
  const next = regenerateVariants([{ name: 'Color', values: ['Red'] }], previous, fresh)
  assert.equal(next.length, 1)
  assert.equal(next[0].id, 'v1')
  assert.equal(next[0].image, 'r.jpg')
  assert.deepEqual(next[0].options, { Color: 'Red' })
})

test('a generated title follows a reorder of the options, a custom title does not', () => {
  const previous = [{ id: 'v1', title: 'Red / S', options: { Color: 'Red', Size: 'S' }, sku: 'S1', price: '', stock: '1', image: '', isActive: true }]
  const next = regenerateVariants([{ name: 'Size', values: ['S'] }, { name: 'Color', values: ['Red'] }], previous, fresh)
  assert.equal(next[0].id, 'v1')
  assert.equal(next[0].title, 'S / Red')
})

test('a saved row is matched once even when two combinations could claim it', () => {
  const previous = [{ id: 'v1', title: 'Red', options: { Color: 'Red' }, sku: 'S1', price: '', stock: '1', image: '', isActive: true }]
  const next = regenerateVariants([{ name: 'Color', values: ['Red', 'Red'] }], previous, fresh)
  assert.equal(next.filter(v => v.id === 'v1').length, 1)
})

const saved = (id, title, options, over = {}) => ({ id, title, options, sku: `DZ-${id}`, price: '', stock: '1', image: `${id}.jpg`, isActive: true, ...over })
const existingOf = rows => rows.map(v => ({ id: v.id, sku: v.sku, isActive: v.isActive !== false }))

test('an active row wins over a hidden row with the same options, so an option edit never deletes it', () => {
  // The sync's state after a colour was re-listed on Daraz under a new SkuId: old row hidden, new row active.
  const rows = [
    saved('old', 'Black', { Color: 'Black' }, { isActive: false }),
    saved('new', 'Black', { Color: 'Black' }),
    saved('grn', 'Green', { Color: 'Green' }),
  ]
  const next = regenerateVariants([{ name: 'Color', values: ['Black', 'Green', 'Red'] }], rows, fresh)
  assert.deepEqual(next.map(v => v.id), ['new', 'grn', undefined])
  const plan = planVariantWrites(existingOf(rows), next)
  assert.deepEqual(plan.update.map(v => v.id), ['new', 'grn'])
  assert.equal(plan.create.length, 1)
  assert.deepEqual(plan.deleteIds, [], 'the hidden row is left alone and nothing active is deleted')
  // The same by title, when the options maps no longer match.
  const byTitle = regenerateVariants([{ name: 'Colour', values: ['Black'] }], rows.slice(0, 2).map(v => ({ ...v, options: {} })), fresh)
  assert.equal(byTitle[0].id, 'new')
  // With no active row to take, the hidden one is still kept.
  assert.equal(regenerateVariants([{ name: 'Color', values: ['Black'] }], rows.slice(0, 1), fresh)[0].id, 'old')
})

test('renaming an option keeps rows whose titles are their own', () => {
  const rows = [saved('a', 'Midnight', { Color: 'Black' }), saved('b', 'Forest', { Color: 'Green' })]
  const next = regenerateVariants([{ name: 'Colour', values: ['Black', 'Green'] }], rows, fresh)
  assert.deepEqual(next.map(v => [v.id, v.title, v.options, v.image]), [
    ['a', 'Midnight', { Colour: 'Black' }, 'a.jpg'],
    ['b', 'Forest', { Colour: 'Green' }, 'b.jpg'],
  ])
  assert.deepEqual(planVariantWrites(existingOf(rows), next).deleteIds, [])
  // Two options, both renamed.
  const two = [saved('x', 'Small night', { Size: 'S', Color: 'Black' }), saved('y', 'Large night', { Size: 'L', Color: 'Black' })]
  const renamed = regenerateVariants([{ name: 'Fit', values: ['S', 'L'] }, { name: 'Shade', values: ['Black'] }], two, fresh)
  assert.deepEqual(renamed.map(v => v.id), ['x', 'y'])
})

test('a closer match is never lost to a looser one of an earlier combination', () => {
  // "Black" by title could claim row t, which is the exact options match of the second combination.
  const rows = [saved('t', 'Black', { Color: 'Night' }), saved('o', 'Dark', { Color: 'Black' })]
  const next = regenerateVariants([{ name: 'Color', values: ['Black', 'Night'] }], rows, fresh)
  assert.deepEqual(next.map(v => v.id), ['o', 't'])
})

test('a row with no option values matches no combination by values', () => {
  const rows = [saved('n', 'Option 1', {})]
  const next = regenerateVariants([{ name: 'Color', values: ['Black'] }], rows, fresh)
  assert.equal(next[0].id, undefined)
  // The save would delete it: the form counts that and asks first.
  assert.equal(countDroppedVariants(rows, next), 1)
})

test('countDroppedVariants: active saved rows missing from what is sent, by id or sku; hidden ones and an untouched section do not count', () => {
  const rows = [saved('a', 'A', {}), saved('b', 'B', {}), saved('h', 'H', {}, { isActive: false })]
  assert.equal(countDroppedVariants(rows, undefined), 0)
  assert.equal(countDroppedVariants(rows, [{ id: 'a' }, { id: 'b' }]), 0)
  assert.equal(countDroppedVariants(rows, [{ id: 'a' }]), 1)
  assert.equal(countDroppedVariants(rows, [{ sku: 'DZ-a' }, { sku: 'DZ-b' }]), 0)
  assert.equal(countDroppedVariants(rows, []), 2)
})
