import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Reads source, like public-scope.test.mjs: what a shop shows the public, that the follow
// routes are never cached, and that the follower lift is wired to the real followed list.

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

const ROUTES = [
  'src/app/api/shops/[slug]/state/route.ts',
  'src/app/api/shops/[slug]/follow/route.ts',
  'src/app/api/follows/route.ts',
  'src/app/api/follows/products/route.ts',
]

function files(dir, out = []) {
  for (const name of readdirSync(root + dir)) {
    const path = `${dir}/${name}`
    if (statSync(root + path).isDirectory()) files(path, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(path)
  }
  return out
}

test('the public shop select holds thirteen columns and nothing private', () => {
  const text = src('src/lib/catalog/shops.ts')
  const select = /export const PUBLIC_SHOP_PAGE_SELECT = \{([^}]*)\}/.exec(text)?.[1] ?? ''
  const keys = [...select.matchAll(/(\w+): true/g)].map(m => m[1]).sort()
  assert.deepEqual(keys, [
    'accent', 'banner', 'featured', 'id', 'logo', 'name', 'pageTemplate', 'productCount', 'publicSince', 'ratingAvg', 'ratingCount', 'slug', 'themePreset',
  ])
  for (const forbidden of ['tier', 'pickupAddress', 'phone', 'pricePercent', 'dailyOrderLimit', 'vendor', 'catalogNote']) {
    assert.equal(select.includes(forbidden), false, forbidden)
  }
})

test('the tier orders the shop list and is never selected', () => {
  const text = src('src/lib/catalog/shops.ts')
  // Read once, beside the id, for shopListOrder; the rows handed back come from the public select
  // (shop-order.test.mjs pins the order itself and the rest of this).
  assert.ok(text.includes('select: { id: true, featured: true, tier: true, createdAt: true }'))
  assert.equal([...text.matchAll(/tier: true/g)].length, 1)
})

test('a shop is read for the public only through the two public selects', () => {
  for (const file of ROUTES) {
    const text = src(file)
    for (const m of text.matchAll(/prisma\.shop\.\w+\(\{[\s\S]*?\}\)/g)) {
      assert.match(m[0], /select: (PUBLIC_SHOP_PAGE_SELECT|\{ id: true \})/, `${file}: ${m[0]}`)
    }
    assert.doesNotMatch(text, /include:/, file)
  }
})

test('every follow route is answered per request and takes its shops from the scope', () => {
  for (const file of ROUTES) {
    const text = src(file)
    assert.match(text, /export const dynamic = 'force-dynamic'/, file)
    assert.match(text, /getShopScope\(\)/, file)
  }
})

test('following needs a signed-in customer, and says so the same way', () => {
  const text = src('src/app/api/shops/[slug]/follow/route.ts')
  assert.match(text, /\{ error: 'Not authenticated' \}, \{ status: 401 \}/)
  assert.equal([...text.matchAll(/if \(!user\) return SIGNED_OUT\(\)/g)].length, 2)
})

test('products from followed shops come from open shops only, and only with the marketplace on', () => {
  const text = src('src/app/api/follows/products/route.ts')
  assert.match(text, /if \(!scope\.marketplace\) return empty\(\)/)
  assert.match(text, /new Set\(scope\.listShopIds\)/)
  assert.match(text, /rankedRow\(/)
  assert.match(text, /AND: listWhere\(scope\)/)
  assert.match(text, /toCard\(row, \{ marketplace: true, tracked: true, platformShopIds: scope\.platformShopIds, orderableShopIds: scope\.sellingShopIds \}\)/)
})

test('no caller of the ranked list passes an empty followed list literally', () => {
  const callers = files('src').filter(f => /rankedIds\(/.test(src(f)) && f !== 'src/lib/catalog/listing.ts')
  // A shop's own store page ranks within one shop: every match is of that shop, so a lift for
  // followed shops would move nothing. It must say so by asking for that one shop.
  // The Collections template's sections (store-sections.ts) rank within one shop the same way.
  const STORE = 'src/components/shop/ShopView.tsx'
  const SECTIONS = 'src/lib/catalog/store-sections.ts'
  assert.deepEqual(callers.sort(), ['src/app/api/products/route.ts', 'src/components/shop/ProductsListing.tsx', STORE, SECTIONS])
  assert.match(src(STORE), /rankedIds\(\s*\{ shopId, /)
  assert.match(src(SECTIONS), /rankedIds\(\s*\{ shopId, /)
  for (const file of callers) {
    const text = src(file)
    assert.doesNotMatch(text, /followedShopIds: \[\]/, file)
    if (file === STORE || file === SECTIONS) continue
    assert.doesNotMatch(text, /followedShopIds: string\[\] = \[\]/, file)
    assert.match(text, /followedShopIds\((viewerId|viewer\.sub)\)/, file)
  }
})

test('the sign-in pages share one return rule, and the register page returns only for a pending action', () => {
  const login = src('src/app/(shop)/login/page.tsx')
  assert.match(login, /import \{ safeReturnTo, afterLoginPath \} from '@\/lib\/catalog\/pending-action'/)
  assert.doesNotMatch(login, /function safeReturnTo/)
  const register = src('src/app/(shop)/register/page.tsx')
  assert.match(register, /returnAfterRegister\(window\.sessionStorage, /)
  assert.doesNotMatch(register, /useSearchParams/)
})

test('the follow button sends a signed-out visitor to sign in with returnTo, and takes the wish before it asks', () => {
  const text = src('src/components/shop/FollowButton.tsx')
  assert.match(text, /\/login\?returnTo=\$\{encodeURIComponent\(path\)\}/)
  assert.doesNotMatch(text, /[?&](next|redirect)=/)
  assert.match(text, /Sign in to follow shops/)
  assert.match(text, /You now follow \$\{shopName\}/)
  assert.ok(text.indexOf('takeAction(store') < text.indexOf('await send(true)'), 'the action is taken before the request')
})

test('the account hub offers followed shops only with the marketplace on', () => {
  const text = src('src/app/(shop)/account/page.tsx')
  const nav = /const NAV = \[([\s\S]*?)\n\]/.exec(text)?.[1] ?? ''
  assert.equal(nav.includes('/account/following'), false)
  assert.match(text, /const nav = marketplace \? /)
})
