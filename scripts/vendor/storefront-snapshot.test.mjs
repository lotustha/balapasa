import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summarize, compareSnapshots, isLocalBase } from './storefront-snapshot.mjs'

const PICKS = { inactive: { id: 'gone-id', slug: 'gone-slug' } }
const list = products => JSON.stringify({ products, total: products.length, page: 1, totalPages: 1 })
const item = (id, price = 100, salePrice = null) => ({ id, slug: `s-${id}`, price, salePrice, images: [], category: { name: 'C', slug: 'c' } })
const detail = extra => JSON.stringify({
  id: 'p1', slug: 's-p1', price: 100, salePrice: 80, canReview: false,
  category: { id: 'c', name: 'C', slug: 'c' },
  variants: [{ id: 'v1', price: 90 }, { id: 'v2', price: 95 }],
  options: [{ id: 'o1', name: 'Colour' }],
  plan: null,
  reviews: [{ id: 'r1', rating: 5, user: { name: 'A', avatar: null } }],
  ...extra,
})
const snap = (body, { status = 200, type = 'application/json', name = 'GET /x' } = {}) =>
  ({ entries: [{ name, status, ...summarize({ type, text: body, picks: PICKS }) }] })
const problems = (before, after) => compareSnapshots(before, after).differences

test('a list records its ids in order, its totals, the keys of its first item and every price', () => {
  const s = summarize({ type: 'application/json', text: list([item('a', 100, 80), item('b', 50)]), picks: PICKS })
  assert.deepEqual(s.order.products, ['a', 'b'])
  assert.deepEqual(s.numbers, { total: 2, totalPages: 1 })
  assert.deepEqual(s.keys['products[0]'], ['category', 'id', 'images', 'price', 'salePrice', 'slug'])
  assert.deepEqual(s.prices.products, { a: [100, 80], b: [50, null] })
})

test('a detail answer records its keys, prices, counts and the keys of what the product screen reads', () => {
  const s = summarize({ type: 'application/json', text: detail(), picks: PICKS })
  assert.deepEqual(s.prices.$, { p1: [100, 80] })
  assert.deepEqual(s.numbers, { variants: 2, options: 1, reviews: 1 })
  assert.deepEqual(s.keys['variants[0]'], ['id', 'price'])
  assert.deepEqual(s.keys['reviews[0].user'], ['avatar', 'name'])
  assert.deepEqual(s.keys.category, ['id', 'name', 'slug'])
  assert.ok(s.keys.$.includes('canReview'))
  assert.equal(s.keys.plan, undefined)
})

test('a page records its product links once each in order, and the three marketplace texts', () => {
  const html = '<a href="/products/one">x</a><a href="/products/one">y</a><a href="/products/two?ref=1">z</a><p>Sold by A</p>'
  const s = summarize({ type: 'text/html', text: html, picks: PICKS })
  assert.deepEqual(s.order.links, ['one', 'two'])
  assert.deepEqual(s.forbidden, { 'the text "Sold by"': true, 'the text "Featured shops"': false, 'the text "shops you follow"': false, 'the inactive product': false })
})

test('the sitemap and the feed record whether the inactive product appears', () => {
  const sitemap = '<urlset><url><loc>https://shop.invalid/products/one</loc></url><url><loc>https://shop.invalid/products/gone-slug</loc></url></urlset>'
  assert.equal(summarize({ type: 'application/xml', text: sitemap, picks: PICKS }).forbidden['the inactive product'], true)
  const feed = '<rss><item><g:id>a</g:id><link>https://shop.invalid/products/one</link></item><item><g:id>gone-id</g:id></item></rss>'
  const s = summarize({ type: 'application/xml', text: feed, picks: PICKS })
  assert.deepEqual(s.order.ids, ['a', 'gone-id'])
  assert.equal(s.forbidden['the inactive product'], true)
  const clean = '<rss><item><g:id>a</g:id><link>https://shop.invalid/products/one</link></item></rss>'
  assert.equal(summarize({ type: 'application/xml', text: clean, picks: PICKS }).forbidden['the inactive product'], false)
})

test('two snapshots of the same answers compare clean', () => {
  assert.deepEqual(problems(snap(list([item('a'), item('b')])), snap(list([item('a'), item('b')]))), [])
  assert.deepEqual(problems(snap(detail()), snap(detail())), [])
})

test('a changed status, order, total or price is a difference', () => {
  const before = snap(list([item('a'), item('b')]))
  assert.equal(problems(before, snap(list([item('a'), item('b')]), { status: 500 })).length, 1)
  assert.match(problems(before, snap(list([item('b'), item('a')])))[0], /order/)
  assert.match(problems(before, snap(list([item('a')]))).join('\n'), /total/)
  assert.match(problems(before, snap(list([item('a', 101), item('b')])))[0], /price/)
  assert.match(problems(before, snap(list([item('a', 100, 90), item('b')])))[0], /price/)
})

test('a key that is gone at any recorded level is a difference; an added key is information only', () => {
  const before = snap(detail())
  const gone = compareSnapshots(before, snap(detail({ variants: [{ id: 'v1' }, { id: 'v2' }] })))
  assert.match(gone.differences.join('\n'), /variants\[0\].*price/)
  const top = compareSnapshots(before, snap(detail({ canReview: undefined })))
  assert.match(top.differences.join('\n'), /canReview/)
  const added = compareSnapshots(before, snap(detail({ shopId: null, rankScore: 0 })))
  assert.deepEqual(added.differences, [])
  assert.match(added.information.join('\n'), /shopId/)
  assert.match(added.information.join('\n'), /rankScore/)
})

test('a different number of variants, options or reviews is a difference', () => {
  assert.match(problems(snap(detail()), snap(detail({ variants: [{ id: 'v1', price: 90 }] }))).join('\n'), /variants/)
  assert.match(problems(snap(detail()), snap(detail({ reviews: [] }))).join('\n'), /reviews/)
})

test('the inactive product or a marketplace text appearing is a difference, even when it was there before', () => {
  const page = '<a href="/products/one">x</a>'
  assert.deepEqual(problems(snap(page, { type: 'text/html' }), snap(page, { type: 'text/html' })), [])
  assert.match(problems(snap(page, { type: 'text/html' }), snap(page + 'Featured shops', { type: 'text/html' }))[0], /Featured shops/)
  const leaking = '<loc>https://shop.invalid/products/gone-slug</loc>'
  assert.match(problems(snap(leaking, { type: 'application/xml' }), snap(leaking, { type: 'application/xml' }))[0], /inactive/)
})

test('an address missing from the later snapshot is a difference', () => {
  assert.match(problems(snap(list([item('a')])), { entries: [] })[0], /missing/)
})

test('an address marked unordered is compared as a set', () => {
  const before = snap(list([item('a'), item('b')]))
  const after = snap(list([item('b'), item('a')]))
  before.entries[0].unordered = true
  after.entries[0].unordered = true
  assert.deepEqual(problems(before, after), [])
  after.entries[0].order.products = ['b', 'c']
  assert.match(problems(before, after)[0], /order/)
})

test('only a local server address is accepted', () => {
  assert.equal(isLocalBase('http://localhost:3000'), true)
  assert.equal(isLocalBase('http://127.0.0.1:3000'), true)
  assert.equal(isLocalBase('https://shop.example.invalid'), false)
  assert.equal(isLocalBase('http://localhost.example.invalid'), false)
})
