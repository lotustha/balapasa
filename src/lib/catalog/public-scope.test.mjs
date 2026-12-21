import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Reads source, like scripts/daraz/catalog-read-only.test.mjs: every public read of products
// takes its shop filter from the one scope (src/lib/catalog/scope.ts), and nothing says
// "public" a second way.

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

const LIST = [
  'src/app/api/products/route.ts',
  'src/app/api/categories/route.ts',
  'src/app/api/promotions/route.ts',
  'src/lib/catalog/chrome-categories.ts',      // the shop layout's category read
  'src/components/shop/ProductsListing.tsx',   // the body of /products
  'src/lib/catalog/listing.ts',                // the ranked lists
  'src/components/shop/ProductView.tsx',       // the body of a product page
  'src/components/home/NewlyAddedProducts.tsx',
  'src/components/home/FeaturedProducts.tsx',
  'src/lib/back-in-stock.ts',
  'src/lib/catalog/home-market.ts',            // deals, trending, best-selling categories, category rows
]

// Files whose list reads moved into src/lib/catalog/home-market.ts: each takes the scope and
// hands it to the shared read, which is in LIST above.
const SHARED_READ = {
  'src/app/api/products/trending/route.ts': /\btrending\(scope\)/,
  'src/app/api/categories/route.ts': /\btopCategories\(scope, limit\)/,
  'src/app/api/deals/route.ts': /\bdealOfDay\(scope\)/,
  'src/app/(shop)/deals/page.tsx': /getShopScope\(\)\.then\(scope => flashDeals\(scope, DEALS_SHOWN\)\)/,
}

test('the shop layout reads its categories through the shared read', () => {
  // The layout's body is StorefrontFrame (shared with the Marketplace 404); the layout only uses it.
  assert.match(src('src/components/layout/StorefrontFrame.tsx'), /import \{ getShopCategories \} from '@\/lib\/catalog\/chrome-categories'/)
  assert.match(src('src/app/(shop)/layout.tsx'), /import StorefrontFrame from '@\/components\/layout\/StorefrontFrame'/)
  assert.match(src('src/app/(shop)/layout.tsx'), /<StorefrontFrame>\{children\}<\/StorefrontFrame>/)
})

test('the reads moved into home-market.ts are called with the scope', () => {
  for (const [file, call] of Object.entries(SHARED_READ)) {
    const text = src(file)
    assert.match(text, /from '@\/lib\/catalog\/scope'/, `${file} does not import the scope`)
    assert.match(text, /from '@\/lib\/catalog\/home-market'/, `${file} does not use the shared read`)
    assert.match(text, call, `${file} does not pass the scope to the shared read`)
  }
  // Every query there takes the list filter: one listWhere or listSql per read.
  const shared = src('src/lib/catalog/home-market.ts')
  assert.ok((shared.match(/\blist(Where|Sql)\(scope/g) ?? []).length >= 7, 'every read in home-market.ts uses the list filter')
})

const BY_ID = [
  'src/app/api/products/[id]/route.ts',
  'src/app/api/products/slug/[slug]/route.ts',
  'src/app/api/products/cart-flags/route.ts',
  'src/app/api/products/[id]/view/route.ts',
  'src/app/api/products/[id]/questions/route.ts',
  'src/app/api/products/[id]/notify-restock/route.ts',
  'src/app/api/reviews/route.ts',
  'src/app/(shop)/products/[slug]/page.tsx',   // its metadata
  'src/components/shop/ProductView.tsx',
  'src/app/(shop)/products/[slug]/opengraph-image.tsx',
]

test('every browsing list takes the list filter from the scope', () => {
  for (const file of LIST) {
    const text = src(file)
    assert.match(text, /from '@\/lib\/catalog\/scope'/, `${file} does not import the scope`)
    assert.match(text, /\blist(Where|Sql)\(scope|getShopScope\(\)\.then\(listWhere\)/, `${file} does not use listWhere or listSql`)
  }
})

test('things already held use the visible filter, so a closed shop never empties them', () => {
  assert.match(src('src/app/api/wishlist/route.ts'), /visibleWhere\(scope\)/)
  const list = src('src/app/api/products/route.ts')
  // Once for the slugs branch, once for the ids branch.
  assert.ok((list.match(/visibleWhere\(scope\)/g) ?? []).length >= 2, 'the slugs and ids branches both use visibleWhere')
})

test('every read of one product by id or slug asks whether the caller may open it', () => {
  for (const file of BY_ID) {
    assert.match(src(file), /\b(canOpen|callerCanOpen)\(/, `${file} does not check canOpen`)
  }
})

test('a product that may not be opened is answered like a missing one', () => {
  for (const file of BY_ID.filter(f => f.includes('/api/') && !f.includes('cart-flags'))) {
    assert.match(src(file), /Product not found/, `${file} does not answer Product not found`)
  }
  assert.match(src('src/components/shop/ProductView.tsx'), /notFound\(\)/)
})

test('the product page decides its 404 in the layout, outside the loading boundary', () => {
  // With a loading.tsx the status is sent before the page runs; only a layout can still say 404.
  const text = src('src/app/(shop)/products/[slug]/layout.tsx')
  assert.match(text, /canOpen\(await getShopScope\(\), product\)/)
  assert.match(text, /notFound\(\)/)
})

test('the sitemap keeps its active test and adds the page filter', () => {
  const text = src('src/app/sitemap.ts')
  assert.match(text, /isActive: true, AND: pageWhere\(scope\)/)
})

test('the feed keeps its active test and adds the orderable filter, with no bare include', () => {
  const text = src('src/app/api/facebook/catalog/route.ts')
  assert.match(text, /isActive: true, AND: orderableWhere\(scope\)/)
  assert.doesNotMatch(text, /include:/)
})

test('robots keeps crawlers out of the vendor panel and the preview', () => {
  const text = src('src/app/robots.ts')
  assert.match(text, /'\/vendor\/'/)
  assert.match(text, /'\/preview\/'/)
})

test('the search can be limited to shops, in the ranked statement and in the fallback', () => {
  const text = src('src/lib/product-search.ts')
  assert.match(text, /opts\??: \{ shopIds\?: string\[\] \| null; noShop\?: boolean \}/)
  // The raw statement and the plain fallback each carry the shop condition.
  assert.match(text, /WHERE is_active\s+AND \$\{shopSql\}/)
  assert.match(text, /isActive: true,\s+\.\.\.shopWhere/)
})

test('public search callers pass the listable shops', () => {
  for (const file of ['src/app/api/products/route.ts', 'src/components/shop/ProductsListing.tsx']) {
    assert.match(src(file), /searchProductIds\([^)]*\{ shopIds: scope\.listShopIds, noShop: scope\.noShop\.listable \}\)/, file)
  }
})

test('bundle components come only from listable shops', () => {
  const text = src('src/lib/bundle.ts')
  assert.match(text, /listShopWhere\(scope\)/)
})

test('a seller\'s description is cleaned on the server before the page shows it', () => {
  const text = src('src/components/shop/ProductView.tsx')
  // pageDescription picks the cleaner: the seller rules for a product made here, which keep its
  // /uploads/ pictures, the Daraz rules for the rest (clean-html.test.mjs).
  assert.match(text, /description: pageDescription\(product\.description, \{ platform, master \}\)/)
  assert.match(text, /const \{ blockedAt: _blocked, reviewState: _review, master, \.\.\.shown \} = product/)
  assert.match(text, /\n\s*master: true,\n/)
  assert.match(text, /platformShopIds/)
})

test('the admin screens that used the public list now ask for staff mode', () => {
  for (const file of [
    'src/app/(admin)/admin/inventory/page.tsx',
    'src/app/(admin)/admin/coupons/page.tsx',
    'src/components/admin/ProductForm.tsx',
  ]) {
    const calls = src(file).match(/fetch\([`']\/api\/products\?[^\n]*/g) ?? []
    assert.ok(calls.length > 0, `${file} has no list call`)
    for (const call of calls) assert.match(call, /admin=true/, `${file}: ${call}`)
  }
})

test('no public file filters products by is_active without the scope beside it', () => {
  // Raw SQL in public code that reads products must carry the scope's SQL twin.
  for (const file of ['src/app/api/categories/route.ts', 'src/lib/catalog/home-market.ts']) {
    const text = src(file)
    for (const m of text.matchAll(/p\.is_active = true[^\n]*/g)) {
      assert.match(m[0], /listSql\(scope, 'p'\)/, `${file}: ${m[0]}`)
    }
  }
})

// ── Shop modes: the columns are read, and the live answers carry them ────────

test('both raw shop SELECTs read the five mode columns', () => {
  for (const file of ['src/lib/catalog/scope.ts', 'src/lib/catalog/admin.ts']) {
    const text = readFileSync(root + file, 'utf8')
    assert.match(text, /s\.holiday_start, s\.holiday_end, s\.maintenance_since, s\.maintenance_until, s\.maintenance_by,/, file)
    for (const fact of ['holidayStart: r.holiday_start', 'holidayEnd: r.holiday_end', 'maintenanceSince: r.maintenance_since', 'maintenanceUntil: r.maintenance_until', 'maintenanceBy: r.maintenance_by']) {
      assert.ok(text.includes(fact), `${file}: ${fact}`)
    }
  }
})

test('the order cutoff is read only for a selling shop with a holiday ahead, while checkout is live', () => {
  const text = readFileSync(root + 'src/lib/catalog/scope.ts', 'utf8').replace(/\r\n/g, '\n')
  assert.match(text, /const ahead = checkout\n\s*\? rows\.filter\(r => r\.holiday_start !== null && r\.holiday_start > day && sellingFacts\.get\(r\.id\)\?\.selling === true\)\n\s*: \[\]/)
  assert.match(text, /const cutoffs = ahead\.length > 0 \? await holidayCutoffs\(/)
  assert.equal(text.split('holidayCutoffs(').length - 1, 1)
  assert.match(text, /holidayCutoff: cutoffOf\.get\(r\.id\) \?\? null,/)
})

test('the state route answers until and held', () => {
  const text = readFileSync(root + 'src/app/api/shops/[slug]/state/route.ts', 'utf8')
  assert.match(text, /\.\.\.\(taking\.until !== undefined \? \{ until: taking\.until, held: taking\.held === true \} : \{\}\),/)
  assert.match(text, /\.\.\.\(taking\.beforeHoliday \? \{ beforeHoliday: true \} : \{\}\),/)
  // Still uncached, and still one answer shape for every other shop.
  assert.match(text, /takingOrders: taking\.takingOrders, reason: taking\.reason,/)
  assert.match(text, /'Cache-Control': 'private, no-store'/)
})

test('cart-flags resolves a product with no shop to the house shop and passes the closed reason, until and held', () => {
  const text = readFileSync(root + 'src/app/api/products/cart-flags/route.ts', 'utf8')
  assert.match(text, /const sid = r\.shopId \?\? scope\.houseShopId/)
  assert.match(text, /const detail = sid \? \{ reason: scope\.closed\[sid\], until: scope\.closedUntil\?\.\[sid\], held: scope\.held\?\.\[sid\] === true \} : undefined/)
  assert.match(text, /cartFlagBlock\(block, names\.get\(r\.shopId\), detail\)/)
})

test('the followed shops answer says why a shop is closed and until when, only for a shop in a mode', () => {
  const text = readFileSync(root + 'src/app/api/follows/route.ts', 'utf8').replace(/\r\n/g, '\n')
  // With no mode set a row has exactly the keys it always had: the two are spread in, never always there.
  assert.match(text, /\.\.\.\(taking\?\.reason === 'holiday' \|\| taking\?\.reason === 'maintenance' \? \{ reason: taking\.reason, until: taking\.until \?\? null \} : \{\}\),/)
  assert.doesNotMatch(text, /reason: taking\?\.reason \?\? null|until: taking\?\.until \?\? null/)
  assert.match(text, /takingOrders: taking\?\.takingOrders === true,/)
})

test('the settle query binds its times and never uses now()', () => {
  const text = readFileSync(root + 'src/lib/modes-settle.ts', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.match(text, /const since = new Date\(now\.getTime\(\) - 73 \* 3600e3\)/)
  assert.match(text, /const yesterday = addDays\(nepalDayOf\(now\), -1\)/)
  assert.match(text, /WHERE holiday_end >= \$\{yesterday\} OR maintenance_until > \$\{since\}/)
  assert.doesNotMatch(text, /now\(\)|CURRENT_TIMESTAMP|current_date/i)
  assert.match(text, /times\.push\(\.\.\.shopBoundaries\(\{/)
})
