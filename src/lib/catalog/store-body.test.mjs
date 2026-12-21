import test from 'node:test'
import assert from 'node:assert/strict'
import {
  storeDeal, storeUnder, storePageHref, storeFiltered, storeQuickFilters, dealsBand, newInStore, tileCount, DEALS_HALF_TITLE, DEALS_SALE_TITLE,
} from './store-page.ts'

// The rules of the four store page designs' bodies (shop/templates): the quick filters' values,
// the deals band's pick and the counts that keep a row full.

// ── The two filters the quick chips and the deals "See all" set ──────────────

test('a deal filter is "half" (50% off and more) or "sale" (any live sale); anything else is none', () => {
  assert.equal(storeDeal('half'), 'half')
  assert.equal(storeDeal('sale'), 'sale')
  for (const raw of [undefined, null, '', 'HALF', '50', 'x']) assert.equal(storeDeal(raw), null, String(raw))
})

test('a price ceiling is a whole number of rupees from 1; anything else is none', () => {
  assert.equal(storeUnder('200'), 200)
  assert.equal(storeUnder('1'), 1)
  for (const raw of [undefined, null, '', '0', '-5', '2.5', 'abc', '1e3', '99999999999']) assert.equal(storeUnder(raw), null, String(raw))
})

test('a store link carries the deal and the price ceiling, and drops them when not valid', () => {
  assert.equal(storePageHref('', 's', { deal: 'half', under: '200' }), '/shop/s?deal=half&under=200')
  assert.equal(storePageHref('', 's', { deal: 'nope', under: '0' }), '/shop/s')
  assert.equal(storePageHref('', 's', { q: 'lamp', deal: 'sale' }, { page: '2' }), '/shop/s?q=lamp&deal=sale&page=2')
  // Changing either goes back to page 1.
  assert.equal(storePageHref('', 's', { page: '3' }, { under: '200' }), '/shop/s?under=200')
})

test('a deal or a price ceiling makes the page a filtered one (no sections)', () => {
  assert.equal(storeFiltered({ deal: 'half' }), true)
  assert.equal(storeFiltered({ under: '200' }), true)
  assert.equal(storeFiltered({ deal: 'x', under: 'y' }), false)
})

// ── Market's quick filters ───────────────────────────────────────────────────

test('the quick filters are All, Under Rs 200, 50% off and more, Top rated and New arrivals', () => {
  const chips = storeQuickFilters({ linkBase: '', slug: 's', params: {} })
  assert.deepEqual(chips.map(c => c.label), ['All', 'Under Rs 200', '50% off and more', 'Top rated', 'New arrivals'])
  assert.deepEqual(chips.map(c => c.href), ['/shop/s', '/shop/s?under=200', '/shop/s?deal=half', '/shop/s?sort=rating', '/shop/s?sort=newest'])
  assert.deepEqual(chips.filter(c => c.current).map(c => c.key), ['all'])
})

test('a chosen quick filter is current and its chip takes it off again; the others add to it', () => {
  const chips = storeQuickFilters({ linkBase: '', slug: 's', params: { under: '200', q: 'lamp' } })
  const by = Object.fromEntries(chips.map(c => [c.key, c]))
  assert.equal(by.under.current, true)
  assert.equal(by.all.current, false)
  assert.equal(by.under.href, '/shop/s?q=lamp')
  assert.equal(by.half.href, '/shop/s?q=lamp&deal=half&under=200')
  // All clears the quick filters only, never the words.
  assert.equal(by.all.href, '/shop/s?q=lamp')
  const rated = storeQuickFilters({ linkBase: '', slug: 's', params: { sort: 'rating' } })
  assert.equal(rated.find(c => c.key === 'rated').current, true)
  assert.equal(rated.find(c => c.key === 'rated').href, '/shop/s')
  assert.equal(rated.find(c => c.key === 'newest').href, '/shop/s?sort=newest')
})

test('inside the admin preview the quick filters stay in the preview', () => {
  assert.ok(storeQuickFilters({ linkBase: '/p', slug: 's', params: {} }).every(c => c.href.startsWith('/p/shop/s')))
})

// ── The deals band ───────────────────────────────────────────────────────────

const item = (id, price, salePrice) => ({ id, price, salePrice })

test('with three or more products at 50% off or more, the band is "50% off and more", biggest share first', () => {
  const band = dealsBand([item('a', 100, 60), item('b', 100, 40), item('c', 100, 20), item('d', 100, 45), item('e', 100, 10)])
  assert.equal(band.kind, 'half')
  assert.equal(band.title, DEALS_HALF_TITLE)
  assert.equal(DEALS_HALF_TITLE, '50% off and more')
  assert.deepEqual(band.items.map(p => p.id), ['e', 'c', 'b'])
})

test('with fewer than three at 50% off or more, the band is "On sale now" with any discount', () => {
  const band = dealsBand([item('a', 100, 90), item('b', 100, 40), item('c', 100, 70)])
  assert.equal(band.kind, 'sale')
  assert.equal(band.title, DEALS_SALE_TITLE)
  assert.equal(DEALS_SALE_TITLE, 'On sale now')
  assert.deepEqual(band.items.map(p => p.id), ['b', 'c', 'a'])
})

test('exactly 50% off counts, as it does for the "half" filter and the 50% off and more chip', () => {
  const band = dealsBand([item('a', 100, 50), item('b', 100, 50), item('c', 100, 50)])
  assert.equal(band.kind, 'half')
  assert.equal(band.title, DEALS_HALF_TITLE)
  assert.equal(dealsBand([item('a', 100, 50), item('b', 100, 50), item('c', 100, 51)]).kind, 'sale')
})

// ── New in store ─────────────────────────────────────────────────────────────

test('New in store and the popular row share no product', () => {
  const ids = s => s.split('').map(id => ({ id }))
  const popular = ids('abcde')
  const fresh = newInStore(ids('abcdefghij'), popular, 5)
  assert.deepEqual(fresh.map(p => p.id), ['f', 'g', 'h', 'i', 'j'])
  assert.equal(fresh.some(p => popular.some(b => b.id === p.id)), false)
  assert.deepEqual(newInStore(ids('xaybz'), popular, 5).map(p => p.id), ['x', 'y', 'z'])
  assert.deepEqual(newInStore(ids('vwxyz'), [], 3).map(p => p.id), ['v', 'w', 'x'])
})

test('the band holds five, or three when there are three or four, and is left out below three', () => {
  const many = Array.from({ length: 9 }, (_, i) => item(String(i), 100, 10 + i))
  assert.equal(dealsBand(many).items.length, 5)
  assert.equal(dealsBand(many.slice(0, 4)).items.length, 3)
  assert.equal(dealsBand(many.slice(0, 3)).items.length, 3)
  assert.equal(dealsBand(many.slice(0, 2)), null)
  assert.equal(dealsBand([]), null)
})

test('a sale price at or above the price, or none, is no deal', () => {
  assert.equal(dealsBand([item('a', 100, 100), item('b', 100, 120), item('c', 100, null), item('d', 0, 0)]), null)
})

// ── Rows that stay full ──────────────────────────────────────────────────────

test('category tiles come in eights, fours or twos, so no row is half empty', () => {
  assert.equal(tileCount(22), 8)
  assert.equal(tileCount(8), 8)
  assert.equal(tileCount(7), 4)
  assert.equal(tileCount(4), 4)
  assert.equal(tileCount(3), 2)
  assert.equal(tileCount(2), 2)
  assert.equal(tileCount(1), 0)
  assert.equal(tileCount(0), 0)
})
