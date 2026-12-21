import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  STORE_PAGE_SIZE, STORE_SORTS, storeSort, storePageNumber, storePageCount, storePageHref,
  storeTitle, storeEmptyText, shopInitials, logoSrc, shopSitemapPaths, storeTabs, STORE_ANCHORS,
} from './store-page.ts'

// ── The small rules of a shop's store page ───────────────────────────────────

test('a store page holds 24 products', () => {
  assert.equal(STORE_PAGE_SIZE, 24)
})

test('the store page offers the sorts of the products page, best match first', () => {
  assert.deepEqual(STORE_SORTS.map(s => s.value), ['best', 'newest', 'price-asc', 'price-desc', 'rating'])
  assert.equal(STORE_SORTS[0].label, 'Best match')
})

test('no sort, an empty sort and an unknown sort all mean best match', () => {
  assert.equal(storeSort(undefined), 'best')
  assert.equal(storeSort(''), 'best')
  assert.equal(storeSort('tier'), 'best')
  assert.equal(storeSort('price-asc'), 'price-asc')
  assert.equal(storeSort('newest'), 'newest')
})

test('a page number that is missing, zero, negative or not a number is page 1', () => {
  assert.equal(storePageNumber(undefined), 1)
  assert.equal(storePageNumber('0'), 1)
  assert.equal(storePageNumber('-3'), 1)
  assert.equal(storePageNumber('abc'), 1)
  assert.equal(storePageNumber('2.9'), 2)
  assert.equal(storePageNumber('3'), 3)
})

test('25 products make two pages and none make one', () => {
  assert.equal(storePageCount(25), 2)
  assert.equal(storePageCount(24), 1)
  assert.equal(storePageCount(0), 1)
})

test('a store link carries the search, the category and the sort, and drops what is default', () => {
  assert.equal(storePageHref('', 'gadget-house', {}), '/shop/gadget-house')
  assert.equal(storePageHref('', 'gadget-house', { q: 'desk lamp', category: 'home', sort: 'price-asc', page: '2' }),
    '/shop/gadget-house?q=desk+lamp&category=home&sort=price-asc&page=2')
  assert.equal(storePageHref('', 'gadget-house', { sort: 'best', page: '1' }), '/shop/gadget-house')
})

test('changing a filter goes back to page 1, and changing the page keeps the filters', () => {
  const now = { q: 'lamp', category: 'home', page: '3' }
  assert.equal(storePageHref('', 's', now, { category: 'tools' }), '/shop/s?q=lamp&category=tools')
  assert.equal(storePageHref('', 's', now, { category: '' }), '/shop/s?q=lamp')
  assert.equal(storePageHref('', 's', now, { page: '2' }), '/shop/s?q=lamp&category=home&page=2')
  assert.equal(storePageHref('', 's', now, { q: '' }), '/shop/s?category=home')
})

// ── The store tabs row (StoreHead) ───────────────────────────────────────────

const FULL = ['tools', 'best', 'deals', 'categories', 'new', 'chips', 'grid', 'pager']

test('the store tabs are Home, All products with its count, and Categories, each a place on this page', () => {
  const tabs = storeTabs({ linkBase: '', slug: 'trendwave', params: {}, allCount: 1329, blocks: FULL })
  assert.deepEqual(tabs.map(t => t.key), ['home', 'all', 'categories'])
  assert.deepEqual(tabs.map(t => t.label), ['Home', 'All products', 'Categories'])
  assert.equal(tabs[1].count, '1,329')
  assert.equal(tabs[0].href, '/shop/trendwave')
  assert.equal(tabs[1].href, `/shop/trendwave#${STORE_ANCHORS.all}`)
  assert.equal(tabs[2].href, `/shop/trendwave#${STORE_ANCHORS.categories}`)
})

test('Home is the current tab on the plain page; All products on a searched, sorted or later page', () => {
  const now = params => storeTabs({ linkBase: '', slug: 's', params, allCount: 9, blocks: FULL }).filter(t => t.current).map(t => t.key)
  assert.deepEqual(now({}), ['home'])
  assert.deepEqual(now({ q: 'lamp' }), ['all'])
  assert.deepEqual(now({ sort: 'newest' }), ['all'])
  assert.deepEqual(now({ page: '2' }), ['all'])
  assert.deepEqual(now({ category: 'home' }), ['all'])
})

test('Categories goes to the category chips when the page has no categories section, and is left out with neither', () => {
  const noSection = storeTabs({ linkBase: '', slug: 's', params: { q: 'x' }, allCount: 9, blocks: ['tools', 'chips', 'grid', 'pager'] })
  assert.equal(noSection.find(t => t.key === 'categories').href, `/shop/s#${STORE_ANCHORS.chips}`)
  const neither = storeTabs({ linkBase: '', slug: 's', params: {}, allCount: 9, blocks: ['tools', 'grid', 'pager'] })
  assert.deepEqual(neither.map(t => t.key), ['home', 'all'])
})

test('a shop with no products has no tabs row, and there is never a Reviews or About tab', () => {
  assert.deepEqual(storeTabs({ linkBase: '', slug: 's', params: {}, allCount: 0, blocks: ['empty'] }), [])
  const keys = storeTabs({ linkBase: '', slug: 's', params: {}, allCount: 9, blocks: FULL }).map(t => t.key)
  assert.ok(!keys.includes('reviews') && !keys.includes('about'))
})

test('inside the admin preview the tabs stay in the preview', () => {
  const tabs = storeTabs({ linkBase: '/admin/preview', slug: 's', params: {}, allCount: 9, blocks: FULL })
  assert.ok(tabs.every(t => t.href.startsWith('/admin/preview/shop/s')))
})

test('inside the admin preview a store link stays in the preview', () => {
  assert.equal(storePageHref('/preview', 's', { q: 'a' }), '/preview/shop/s?q=a')
})

test('the page title names the shop and the store', () => {
  assert.equal(storeTitle('Gadget House', 'Bala Pasa'), 'Gadget House on Bala Pasa')
})

test('"no products yet" is said only about a shop with no product at all', () => {
  assert.equal(storeEmptyText({ shopHasProducts: false, filtered: false }).title, 'This shop has no products yet.')
  assert.equal(storeEmptyText({ shopHasProducts: false, filtered: true }).title, 'This shop has no products yet.')
  const filtered = storeEmptyText({ shopHasProducts: true, filtered: true })
  assert.notEqual(filtered.title, 'This shop has no products yet.')
  assert.equal(filtered.clear, true)
  assert.equal(storeEmptyText({ shopHasProducts: false, filtered: false }).clear, false)
})

test('a shop with no logo is shown by its initials', () => {
  assert.equal(shopInitials('Gadget House'), 'GH')
  assert.equal(shopInitials('TrendWave'), 'TR')
  assert.equal(shopInitials('  kitchen   corner  shop '), 'KC')
  assert.equal(shopInitials(''), '')
})

test('a logo is shown only from this site or over https', () => {
  assert.equal(logoSrc('/uploads/a.png'), '/uploads/a.png')
  assert.equal(logoSrc('https://img.example/a.png'), 'https://img.example/a.png')
  assert.equal(logoSrc('http://img.example/a.png'), null)
  assert.equal(logoSrc('javascript:alert(1)'), null)
  assert.equal(logoSrc('//evil.example/a.png'), null)
  assert.equal(logoSrc(null), null)
})

test('the sitemap lists store pages only with the marketplace on', () => {
  assert.deepEqual(shopSitemapPaths(false, ['trendwave', 'gadget-house']), [])
  assert.deepEqual(shopSitemapPaths(true, ['trendwave', 'gadget-house']), ['/shops', '/shop/trendwave', '/shop/gadget-house'])
  assert.deepEqual(shopSitemapPaths(true, []), ['/shops'])
})

// ── Source-level: how the pages read ─────────────────────────────────────────

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')
const code = path => src(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '')

test('a shop\'s own page never uses the open-shops filter, so a closed shop still lists its products', () => {
  const text = code('src/components/shop/ShopView.tsx')
  assert.match(text, /within: 'visible'/)
  assert.match(text, /visibleWhere\(scope\)/)
  assert.doesNotMatch(text, /\blistWhere\(|\blistSql\(|listShopIds|noShop\.listable/)
  // In-shop search with an explicit sort is limited to visible shops and to this shop.
  assert.match(text, /searchMatches\([^)]*shopIds: scope\.pageShopIds[^)]*shopId/)
})

test('the store page and the directory are 404 unless the marketplace is on', () => {
  for (const file of ['src/app/(shop)/shop/[slug]/page.tsx', 'src/app/(shop)/shops/page.tsx']) {
    const text = code(file)
    assert.match(text, /if \(!scope\.marketplace\) notFound\(\)/, file)
  }
  assert.match(code('src/components/shop/ShopView.tsx'), /notFound\(\)/)
})

test('a shop reaches the store pages only through the public shop reads', () => {
  for (const file of ['src/components/shop/ShopView.tsx', 'src/app/(shop)/shops/page.tsx']) {
    const text = code(file)
    assert.match(text, /getPublicShop\(|listPublicShops\(/, file)
    assert.doesNotMatch(text, /prisma\.shop\./, `${file} reads a shop row itself`)
  }
})

test('nothing private and no tier is named in the store pages', () => {
  for (const file of [
    'src/components/shop/ShopView.tsx', 'src/components/shop/ShopHeader.tsx', 'src/components/shop/ShopTile.tsx',
    'src/components/shop/ShopSearch.tsx', 'src/app/(shop)/shop/[slug]/page.tsx', 'src/app/(shop)/shops/page.tsx',
  ]) {
    assert.doesNotMatch(code(file), /\btier\b|TIER_LABELS|pickupAddress|pricePercent|dailyOrderLimit|\bphone\b/i, file)
  }
})

test('the Marketplace store page parts name nothing private and no tier either', () => {
  for (const file of [
    'src/components/shop/StoreFront.tsx', 'src/components/shop/templates/Modern.tsx', 'src/components/shop/templates/Classic.tsx',
    'src/components/shop/templates/Market.tsx', 'src/components/shop/templates/Editorial.tsx', 'src/components/shop/templates/AllProducts.tsx',
    'src/components/shop/DealCard.tsx', 'src/lib/catalog/store-sections.ts',
  ]) {
    assert.doesNotMatch(code(file), /\btier\b|TIER_LABELS|pickupAddress|pricePercent|dailyOrderLimit|\bphone\b/i, file)
  }
})

test('the store sections read through the visible filter and the shop, never the open-shops one', () => {
  const text = code('src/lib/catalog/store-sections.ts')
  assert.match(text, /visibleWhere\(scope\)/)
  assert.match(text, /within: 'visible'/)
  assert.doesNotMatch(text, /\blistWhere\(|\blistSql\(|listShopIds|noShop\.listable/)
  for (const fn of ['shopOnSale', 'shopBestDeals', 'shopNewest', 'shopCollections', 'shopCategoryPictures']) assert.match(text, new RegExp(`export async function ${fn}\\(\\s*scope`), fn)
})

test('only the seller preview page passes a shell to ShopView', () => {
  const allowed = 'src/app/(shopframe)/vendor/shops/[shopId]/appearance/preview/page.tsx'
  const callers = readdirSync(root + 'src', { recursive: true })
    .map(f => 'src/' + String(f).replace(/\\/g, '/'))
    .filter(f => /\.(tsx?|jsx?)$/.test(f) && /<ShopView\b/.test(code(f)))
  // Today's two callers, and the seller's preview once Task 16 makes it.
  for (const f of ['src/app/(shop)/shop/[slug]/page.tsx', 'src/app/(preview)/preview/shop/[slug]/page.tsx']) assert.ok(callers.includes(f), f)
  for (const file of callers) {
    if (file === allowed) continue
    assert.doesNotMatch(code(file), /<ShopView\b[^>]*\b(shell|look|viewOnly)=/, `${file} passes a shell, a look or viewOnly`)
  }
  // ShopView chooses from the active theme when no shell is passed.
  assert.match(code('src/components/shop/ShopView.tsx'), /shell \?\? \(await getActiveTheme\(\)\)\.theme\.shell/)
})

test('a store page is filtered by words, a category, a chosen sort or a page past the first', async () => {
  const { storeFiltered } = await import('./store-page.ts')
  assert.equal(storeFiltered({}), false)
  assert.equal(storeFiltered({ page: '1' }), false)
  assert.equal(storeFiltered({ sort: 'best' }), false)
  assert.equal(storeFiltered({ sort: 'nonsense' }), false)
  assert.equal(storeFiltered({ q: 'lamp' }), true)
  assert.equal(storeFiltered({ category: 'audio' }), true)
  assert.equal(storeFiltered({ sort: 'price-asc' }), true)
  assert.equal(storeFiltered({ page: '2' }), true)
})

test('a shop\'s collections are its categories with three or more products, most first, at most four', async () => {
  const { storeCollections } = await import('./store-page.ts')
  const cats = [
    { name: 'Audio', slug: 'audio', count: 3 }, { name: 'Bags', slug: 'bags', count: 2 },
    { name: 'Cables', slug: 'cables', count: 9 }, { name: 'Desk', slug: 'desk', count: 5 },
    { name: 'Eyes', slug: 'eyes', count: 5 }, { name: 'Fans', slug: 'fans', count: 4 },
  ]
  assert.deepEqual(storeCollections(cats).map(c => c.slug), ['cables', 'desk', 'eyes', 'fans'])
  assert.deepEqual(storeCollections([{ name: 'A', slug: 'a', count: 2 }]), [])
})

test('the shops list counts its shops in a sentence, and a name with no shop says so', async () => {
  const { shopsCountLine, noShopCalled } = await import('./store-page.ts')
  assert.equal(shopsCountLine(6, 'Bala Pasa'), '6 shops sell on Bala Pasa')
  assert.equal(shopsCountLine(1, 'Bala Pasa'), '1 shop sells on Bala Pasa')
  assert.equal(shopsCountLine(1200, 'X'), '1,200 shops sell on X')
  assert.equal(noShopCalled('zzzz'), 'No shop is called “zzzz”')
})

test('the sitemap adds the shops through the marketplace rule', () => {
  const text = code('src/app/sitemap.ts')
  assert.match(text, /shopSitemapPaths\(scope\.marketplace,/)
  assert.match(text, /listPublicShops\(scope\)/)
})

// ── Finding a shop by name ───────────────────────────────────────────────────

test('a shop search is trimmed and cut at 60 characters', async () => {
  const { shopQuery } = await import('./store-page.ts')
  assert.equal(shopQuery('  Gadget   House \n'), 'Gadget House')
  assert.equal(shopQuery('a'.repeat(80)), 'a'.repeat(60))
  // A cut that ends on a space leaves no space at the end.
  assert.equal(shopQuery('b'.repeat(59) + ' cdef'), 'b'.repeat(59))
  assert.equal(shopQuery('   '), '')
})

test('something that is not text is an empty search', async () => {
  const { shopQuery } = await import('./store-page.ts')
  for (const raw of [undefined, null, 5, ['shop'], { q: 'shop' }, true]) assert.equal(shopQuery(raw), '', String(raw))
})
