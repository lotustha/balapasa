import test from 'node:test'
import assert from 'node:assert/strict'
import { activeFilters, filterCount, priceParams, sortOptions, resultsHref, sortValue } from './filters.ts'

const base = '/products'

test('each active filter has a label and an address that removes only it', () => {
  const params = { search: 'audio', category: 'audio', onSale: 'true', inStock: 'true', minPrice: '1000', maxPrice: '5000', sort: 'price-asc' }
  const list = activeFilters(params, { base, categoryName: 'Audio' })
  assert.deepEqual(list.map(f => f.label), ['Audio', 'NPR 1,000 to NPR 5,000', 'On sale', 'In stock'])
  for (const f of list) {
    const q = new URL(f.removeHref, 'http://x').searchParams
    // The words searched for and the order chosen are not filters: they stay.
    assert.equal(q.get('search'), 'audio')
    assert.equal(q.get('sort'), 'price-asc')
  }
  const onSale = new URL(list[2].removeHref, 'http://x').searchParams
  assert.equal(onSale.get('onSale'), null)
  assert.equal(onSale.get('inStock'), 'true')
  assert.equal(onSale.get('category'), 'audio')
  assert.equal(onSale.get('minPrice'), '1000')
  const price = new URL(list[1].removeHref, 'http://x').searchParams
  assert.equal(price.get('minPrice'), null)
  assert.equal(price.get('maxPrice'), null)
  assert.equal(price.get('onSale'), 'true')
  // Each address is the listing's own path.
  assert.ok(list.every(f => f.removeHref.startsWith('/products')))
})

test('a filter with no name of its own falls back to words a shopper can read', () => {
  const [cat] = activeFilters({ category: 'phone-accessories' }, { base })
  assert.equal(cat.label, 'Phone Accessories')
  assert.deepEqual(activeFilters({ minPrice: '500' }, { base }).map(f => f.label), ['NPR 500 and over'])
  assert.deepEqual(activeFilters({ maxPrice: '5000' }, { base }).map(f => f.label), ['Up to NPR 5,000'])
  assert.deepEqual(activeFilters({ flash: 'true', isNew: 'true', featured: 'true' }, { base }).map(f => f.label),
    ['Flash deals', 'New arrivals', 'Featured'])
})

test('removing a filter goes back to page one', () => {
  const [f] = activeFilters({ onSale: 'true', page: '3' }, { base })
  assert.equal(new URL(f.removeHref, 'http://x').searchParams.get('page'), null)
  assert.equal(f.removeHref, '/products')
  assert.equal(resultsHref(base, { onSale: 'true', page: '3' }, { inStock: 'true' }), '/products?onSale=true&inStock=true')
  // Unless the change is the page itself.
  assert.equal(resultsHref(base, { onSale: 'true', page: '3' }, { page: '4' }), '/products?onSale=true&page=4')
  assert.equal(resultsHref(base, { onSale: 'true', page: '3' }, { page: '1' }), '/products?onSale=true')
})

test('a price range is whole rupees and the larger one is the maximum', () => {
  assert.deepEqual(priceParams('1000', '5000'), { minPrice: '1000', maxPrice: '5000' })
  assert.deepEqual(priceParams('5000', '1000'), { minPrice: '1000', maxPrice: '5000' })
  assert.deepEqual(priceParams('999.6', ' 2,500 '), { minPrice: '1000', maxPrice: '2500' })
  assert.deepEqual(priceParams('', '80000'), { maxPrice: '80000' })
})

test('blank prices add nothing', () => {
  assert.deepEqual(priceParams('', ''), {})
  assert.deepEqual(priceParams('  ', undefined), {})
  assert.deepEqual(priceParams('abc', '-5'), {})
  assert.deepEqual(priceParams('0', ''), {})
  assert.equal(filterCount({ minPrice: 'abc', maxPrice: '' }), 0)
})

test('Best match is offered only with the switch on', () => {
  const on = sortOptions(true).map(o => o.value)
  const off = sortOptions(false).map(o => o.value)
  assert.equal(on[0], 'best')
  assert.ok(!off.includes('best'))
  assert.deepEqual(off, ['newest', 'price-asc', 'price-desc', 'rating'])
  assert.deepEqual(on.slice(1), off)
  // With no sort asked for, the select shows the order the list is really in.
  assert.equal(sortValue({}, true), 'best')
  assert.equal(sortValue({}, false), 'newest')
  assert.equal(sortValue({ sort: 'rating' }, true), 'rating')
  assert.equal(sortValue({ sort: 'best' }, false), 'newest')
})

test('the count is the number of active filters, without sort and page', () => {
  assert.equal(filterCount({ sort: 'price-asc', page: '2', search: 'audio' }), 0)
  assert.equal(filterCount({ onSale: 'true', minPrice: '1000', maxPrice: '5000' }), 2)
  assert.equal(filterCount({ category: 'audio', flash: 'true', isNew: 'false' }), 2)
})

test('the address keeps the base it is given, for the admin preview', () => {
  assert.equal(resultsHref('/preview/products', { search: 'a b' }, {}), '/preview/products?search=a+b')
  assert.equal(resultsHref('/products', {}, { category: '' }), '/products')
})
