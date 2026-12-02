import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { FEATURED_SHOPS_ROW, FOLLOWED_ROW, featuredShopsRow, readFollowedRow } from './store-page.ts'

// The home page's two marketplace rows: the small rules, and (read from source, like
// public-scope.test.mjs) that neither row can show with the marketplace off.

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

test('the featured row holds up to 8 shops and the followed row up to 8 products', () => {
  assert.equal(FEATURED_SHOPS_ROW, 8)
  assert.equal(FOLLOWED_ROW, 8)
})

test('featured shops are not shown with the marketplace off', () => {
  const shops = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  assert.deepEqual(featuredShopsRow(false, shops), [])
})

test('featured shops are not shown for fewer than two visible shops', () => {
  assert.deepEqual(featuredShopsRow(true, []), [])
  assert.deepEqual(featuredShopsRow(true, [{ id: 'a' }]), [])
  assert.deepEqual(featuredShopsRow(true, [{ id: 'a' }, { id: 'b' }]), [{ id: 'a' }, { id: 'b' }])
})

test('the featured row keeps the order it is given and stops at eight', () => {
  const shops = Array.from({ length: 11 }, (_, i) => ({ id: `s${i}` }))
  assert.deepEqual(featuredShopsRow(true, shops).map(s => s.id), ['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7'])
})

test('the followed row reads only a list of products, and at most eight', () => {
  const card = i => ({ id: `p${i}`, slug: `p-${i}`, name: `P ${i}` })
  assert.deepEqual(readFollowedRow({ products: [card(1), card(2)] }).map(p => p.id), ['p1', 'p2'])
  assert.equal(readFollowedRow({ products: Array.from({ length: 12 }, (_, i) => card(i)) }).length, 8)
})

test('anything that is not a list of products is an empty followed row', () => {
  for (const raw of [null, undefined, 'x', 7, [], {}, { products: null }, { products: 'all' }, { error: 'Could not read' }]) {
    assert.deepEqual(readFollowedRow(raw), [], JSON.stringify(raw))
  }
  // An entry with no id or slug cannot be a card.
  assert.deepEqual(readFollowedRow({ products: [null, 3, { id: 'p1' }, { slug: 's' }, { id: 'p2', slug: 'p-2' }] }).map(p => p.id), ['p2'])
})

// ── Source ───────────────────────────────────────────────────────────────────

test('the featured row reads shops only through the public shop read and the row rule', () => {
  const text = src('src/components/home/FeaturedShops.tsx')
  assert.doesNotMatch(text, /^'use client'/m, 'a server component')
  assert.match(text, /getShopScope\(\)/)
  assert.match(text, /listPublicShops\(scope, \{ take: FEATURED_SHOPS_ROW \}\)/)
  assert.match(text, /featuredShopsRow\(scope\.marketplace, /)
  assert.match(text, /if \(!scope\.marketplace\) return null/, 'no shop is read with the marketplace off')
  assert.doesNotMatch(text, /@\/lib\/prisma|prisma\./)
  assert.match(text, /href="\/shops"/)
  assert.match(text, /overflow-x-auto/)
  assert.match(text, /chip-scroller/)
})

test('the followed row is fetched in the browser, uncached, and reserves no space', () => {
  const text = src('src/components/home/FollowedShopsRow.tsx')
  assert.match(text, /^'use client'/m)
  assert.match(text, /\/api\/follows\/products\?limit=\$\{FOLLOWED_ROW\}/)
  assert.match(text, /cache: 'no-store'/)
  assert.match(text, /if \(products\.length === 0\) return null/)
  assert.match(text, /href="\/account\/following"/)
  assert.match(text, /th-grid th-grid-fill/)
  assert.doesNotMatch(text, /skeleton|animate-pulse/, 'nothing is drawn before the answer arrives')
})

test('the home page supplies both rows, the followed one only with the marketplace on', () => {
  const text = src('src/app/(shop)/page.tsx')
  assert.match(text, /featuredShops:\s*<FeaturedShops \/>/)
  assert.match(text, /followedShops:\s*marketplace \? <FollowedShopsRow \/> : null/)
  assert.match(text, /export const revalidate = 300/, 'the page stays shared cached HTML')
  assert.doesNotMatch(text, /getCurrentUser|cookies\(/, 'and reads no login')
})

test('no tier and nothing private is named in the two rows', () => {
  for (const file of ['src/components/home/FeaturedShops.tsx', 'src/components/home/FollowedShopsRow.tsx']) {
    const text = src(file)
    for (const forbidden of ['tier', 'Top seller', 'Trusted seller', 'Rising seller', 'New seller', 'pickupAddress', 'pricePercent', 'dailyOrderLimit', 'phone']) {
      assert.equal(text.includes(forbidden), false, `${file}: ${forbidden}`)
    }
  }
})

test('the followed row does not offer add-to-cart on a seller\'s product unless its shop is selling', () => {
  const text = src('src/app/api/follows/products/route.ts')
  assert.match(text, /toCard\(row, \{ marketplace: true, tracked: true, platformShopIds: scope\.platformShopIds, orderableShopIds: scope\.sellingShopIds \}\)/)
})
