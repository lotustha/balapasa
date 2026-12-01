import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pinPages, pinProducts, seedProductOf, comparePins, alsoSlugs, SEED_SHOP, PIN_HEADERS } from './pin.mjs'
import { normalizeHtml } from './pin-rules.mjs'

const picks = {
  category: 'bags and travel', word: 'grid',
  products: [{ id: '1', slug: 'box-1' }, { id: '2', slug: 'case-2' }],
  variant: { id: '3', slug: 'ball-3' },
}

test('the pin opens the sixteen pages of the plan, with the picks of the snapshot', () => {
  const pages = pinPages(picks)
  assert.deepEqual(pages.map(p => p.path), [
    '/', '/products', '/products?sort=price-asc', '/products?category=bags%20and%20travel', '/products?search=grid', '/deals',
    '/products/box-1', '/products/ball-3', '/cart', '/login', '/register', '/about', '/faq', '/sell', '/track-order',
    '/this-page-does-not-exist',
  ])
  assert.equal(new Set(pages.map(p => p.name)).size, pages.length)
  for (const p of pages) assert.match(p.name, /^[a-z0-9-]+$/)
})

test('with the switch on the pin also opens the shops, the seed shop and one of its products', () => {
  const pages = pinPages(picks, { switchOn: true, seedProduct: 'seed-gadget-desk-lamp-9920000001' })
  assert.deepEqual(pages.slice(16).map(p => p.path), ['/shops', `/shop/${SEED_SHOP}`, '/products/seed-gadget-desk-lamp-9920000001'])
  assert.equal(pinPages(picks, { switchOn: false, seedProduct: 'seed-x' }).length, 16)
})

test('--also adds one product page per slug after the others, each with its own file name', () => {
  const pages = pinPages(picks, { also: alsoSlugs('seed-look-sub, Seed_Look Video,seed-look-sub,,') })
  assert.deepEqual(pages.slice(16).map(p => p.path), ['/products/seed-look-sub', '/products/Seed_Look%20Video'])
  assert.deepEqual(pages.slice(16).map(p => p.name), ['also-seed-look-sub', 'also-seed-look-video'])
  for (const p of pages) assert.match(p.name, /^[a-z0-9-]+$/)
  const on = pinPages(picks, { switchOn: true, seedProduct: 'seed-x', also: ['box-9'] })
  assert.deepEqual(on.slice(16).map(p => p.path), ['/shops', `/shop/${SEED_SHOP}`, '/products/seed-x', '/products/box-9'])
  assert.equal(pinPages(picks, { also: [] }).length, 16)
  assert.deepEqual(alsoSlugs(null), [])
})

test('two --also slugs that would share a file name are refused', () => {
  assert.throws(() => pinPages(picks, { also: ['a-b', 'A_B'] }), /same file name/)
})

test('the two product pages are two different products', () => {
  assert.deepEqual(pinProducts(picks), ['box-1', 'ball-3'])
  assert.deepEqual(pinProducts({ products: picks.products, variant: { slug: 'box-1' } }), ['box-1', 'case-2'])
  assert.deepEqual(pinProducts({ products: picks.products }), ['box-1', 'case-2'])
  assert.throws(() => pinProducts({ products: [{ slug: 'box-1' }], variant: { slug: 'box-1' } }), /fewer than two/)
})

test('the seed product is the same one whatever order the shop page lists them in', () => {
  const html = '<a href="/products/seed-gadget-wall-hook-set-9920000002">x</a><a href="/products/some-other-product">y</a>'
    + '<a href="/products/seed-gadget-desk-lamp-9920000001?ref=1">z</a><a href="/products/seed-gadget-desk-lamp-9920000001">z</a>'
  assert.equal(seedProductOf(html), 'seed-gadget-desk-lamp-9920000001')
  assert.equal(seedProductOf('<a href="/products/other">x</a>'), null)
})

test('the pin asks as a crawler that Next.js always sends the title and meta tags in the head', () => {
  // Found in Task 1: a product page's <title> was in <head> on one run and streamed into <body> on the next.
  const { HTML_LIMITED_BOT_UA_RE } = createRequire(import.meta.url)('next/dist/shared/lib/router/utils/html-bots.js')
  assert.ok(HTML_LIMITED_BOT_UA_RE instanceof RegExp)
  assert.match(PIN_HEADERS['user-agent'], HTML_LIMITED_BOT_UA_RE)
  assert.doesNotMatch('node', HTML_LIMITED_BOT_UA_RE)
})

test('two runs of the same pages compare clean, and a changed page, status or redirect does not', () => {
  const page = body => normalizeHtml(`<html><head><title>Shop</title></head><body>${body}</body></html>`)
  const run = (over = {}) => ({
    pages: [
      { name: 'home', path: '/', status: 200, location: null },
      { name: 'cart', path: '/cart', status: 200, location: null },
    ],
    html: { home: page('<h1>Shop</h1>'), cart: page('<p>Your cart is empty</p>') },
    ...over,
  })
  assert.deepEqual(comparePins(run(), run()), { differences: [], information: [] })
  // The same page with only the new layout's hooks on it is the same page.
  assert.deepEqual(comparePins(run(), run({ html: { home: page('<h1 class="mk:text-lg" data-mk-x="1">Shop</h1>'), cart: page('<p>Your cart is empty</p>') } })).differences, [])

  const changed = comparePins(run(), run({ html: { home: page('<h1>Store</h1>'), cart: page('<p>Your cart is empty</p>') } })).differences
  assert.equal(changed.length, 1)
  assert.match(changed[0], /^home \(\/\): first difference/)
  assert.ok(changed[0].includes('Shop') && changed[0].includes('Store'))

  const status = run(); status.pages[1] = { ...status.pages[1], status: 404 }
  assert.match(comparePins(run(), status).differences[0], /cart \(\/cart\): status was 200, is 404/)
  const moved = run(); moved.pages[1] = { ...moved.pages[1], location: '/login' }
  assert.match(comparePins(run(), moved).differences[0], /redirected to nowhere, now to \/login/)
  const gone = run(); gone.pages.pop()
  assert.match(comparePins(run(), gone).differences[0], /cart \(\/cart\): missing from the later run/)
  const other = run(); other.pages[0] = { ...other.pages[0], path: '/?x=1' }
  assert.match(comparePins(run(), other).differences[0], /did not look at the same page/)
  const extra = run(); extra.pages.push({ name: 'shops', path: '/shops', status: 200, location: null })
  assert.deepEqual(comparePins(run(), extra), { differences: [], information: ['shops (/shops): not in the earlier run'] })
})
