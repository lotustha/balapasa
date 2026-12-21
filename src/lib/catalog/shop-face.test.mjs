import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  NOT_TAKING_TITLE, NOT_TAKING_TAG, notTakingLine, readShopLive, notTakingReason,
  joinedText, ratingText, countText, shopSeller, productHref, storeHref, soldByShop,
  coverPictures, coverLine,
} from './shop-face.ts'
import { toCard } from './public-product.ts'
import { TIER_LABELS } from './shop-state.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

// ── The closed notice ────────────────────────────────────────────────────────

test('the notice has one title and a second line chosen by the reason', () => {
  assert.equal(NOT_TAKING_TITLE, 'Not taking orders right now')
  assert.equal(NOT_TAKING_TAG, 'Not taking orders right now')
  assert.equal(notTakingLine('limit', 'SEED Kitchen Corner'), "SEED Kitchen Corner has reached today's order limit. It opens again tomorrow.")
  assert.equal(notTakingLine('paused', 'SEED Kitchen Corner'), 'This shop is taking a break.')
  assert.equal(notTakingLine('stale', 'SEED Kitchen Corner'), "This shop's listings are being updated.")
  assert.equal(notTakingLine('not-open', 'SEED Kitchen Corner'), 'Ordering from this shop has not opened yet.')
  assert.equal(notTakingLine('preview', 'SEED Kitchen Corner'), 'Ordering is switched off in preview.')
})

test('busy has its own sentence and is a known reason', () => {
  assert.equal(notTakingLine('busy', 'SEED Kitchen Corner'), 'SEED Kitchen Corner is not taking orders right now.')
  assert.equal(notTakingLine('busy', null), 'This shop is not taking orders right now.')
  assert.deepEqual(readShopLive({ takingOrders: false, reason: 'busy', followers: 1, following: null }),
    { takingOrders: false, reason: 'busy', followers: 1, following: null })
  const live = { takingOrders: false, reason: 'busy', followers: 0, following: null }
  assert.equal(notTakingReason({ live, baked: 'open', preview: false }), 'busy')
})

test('a limit notice with no shop name still reads as a sentence', () => {
  assert.equal(notTakingLine('limit', null), "This shop has reached today's order limit. It opens again tomorrow.")
  assert.equal(notTakingLine('limit', '   '), "This shop has reached today's order limit. It opens again tomorrow.")
})

test('the state route answer is read strictly: anything odd is no answer', () => {
  assert.deepEqual(readShopLive({ takingOrders: true, reason: null, followers: 12, following: false }),
    { takingOrders: true, reason: null, followers: 12, following: false })
  assert.deepEqual(readShopLive({ takingOrders: false, reason: 'limit', followers: 0, following: null }),
    { takingOrders: false, reason: 'limit', followers: 0, following: null })
  // A reason this page does not know is shown as the plain not-open line, never as nothing.
  assert.deepEqual(readShopLive({ takingOrders: false, reason: 'eclipse', followers: '3' }),
    { takingOrders: false, reason: 'not-open', followers: 3, following: null })
  assert.equal(readShopLive(null), null)
  assert.equal(readShopLive({ error: 'Shop not found' }), null)
  assert.equal(readShopLive({ takingOrders: 'yes' }), null)
})

test('the notice follows the state route once it has answered, and the baked fact until then', () => {
  const closed = { takingOrders: false, reason: 'limit', followers: 0, following: null }
  const open = { takingOrders: true, reason: null, followers: 0, following: null }
  // Before the answer: a seller's product never flashes its buy buttons.
  assert.equal(notTakingReason({ live: null, baked: 'not-open', preview: false }), 'not-open')
  assert.equal(notTakingReason({ live: null, baked: 'open', preview: false }), null)
  // After: the route alone decides, whatever was baked.
  assert.equal(notTakingReason({ live: closed, baked: 'open', preview: false }), 'limit')
  assert.equal(notTakingReason({ live: closed, baked: 'not-open', preview: false }), 'limit')
  assert.equal(notTakingReason({ live: open, baked: 'open', preview: false }), null)
  // The preview never sells, whatever the shop's state.
  assert.equal(notTakingReason({ live: open, baked: 'open', preview: true }), 'preview')
  assert.equal(notTakingReason({ live: null, baked: 'open', preview: true }), 'preview')
})

// ── The Sold by box ──────────────────────────────────────────────────────────

test('joined is the month and year of the first public day, in Nepal', () => {
  assert.equal(joinedText('2026-03-14T10:00:00.000Z'), 'Joined March 2026')
  // 19:00 UTC on the 31st is already the 1st in Nepal (UTC+5:45).
  assert.equal(joinedText('2026-03-31T19:00:00.000Z'), 'Joined April 2026')
  assert.equal(joinedText(null), null)
  assert.equal(joinedText('not a date'), null)
})

test('rating and counts are worded for one, many and none', () => {
  assert.equal(ratingText(4.56, 312), '4.6 (312 reviews)')
  assert.equal(ratingText(5, 1), '5.0 (1 review)')
  assert.equal(ratingText(0, 0), 'No reviews yet')
  assert.equal(ratingText(null, 3), 'No reviews yet')
  assert.equal(countText(1240, 'follower'), '1,240 followers')
  assert.equal(countText(1, 'product'), '1 product')
  assert.equal(countText(0, 'follower'), '0 followers')
})

test('the box is given a shop without its tier, its id or anything of the vendor', () => {
  const row = {
    id: 'shop-1', name: 'SEED Gadget House', slug: 'seed-gadget-house', logo: null,
    publicSince: new Date('2026-03-14T10:00:00.000Z'), featured: true,
    productCount: 214, ratingAvg: 4.6, ratingCount: 312, tier: 'TOP', dailyOrderLimit: 100,
    accent: 'teal', banner: '/uploads/images/shop-shop1-banner-a1.webp', pageTemplate: 'market',
  }
  assert.deepEqual(soldByShop(row), {
    name: 'SEED Gadget House', slug: 'seed-gadget-house', logo: null, accent: 'teal',
    productCount: 214, ratingAvg: 4.6, ratingCount: 312, joined: '2026-03-14T10:00:00.000Z',
  })
  assert.equal(soldByShop({ ...row, publicSince: null }).joined, null)
  assert.equal(soldByShop(null), null)
})

test('the structured data names the shop as the seller only when there is one', () => {
  assert.deepEqual(shopSeller({ name: 'SEED Gadget House', slug: 'seed-gadget-house' }, 'https://store.example.invalid', 'Store'),
    { '@type': 'Organization', name: 'SEED Gadget House', url: 'https://store.example.invalid/shop/seed-gadget-house' })
  assert.deepEqual(shopSeller(null, 'https://store.example.invalid', 'Store'),
    { '@type': 'Organization', name: 'Store', url: 'https://store.example.invalid' })
})

test('links keep inside the preview when a base is given', () => {
  assert.equal(productHref(undefined, 'seed-lamp'), '/products/seed-lamp')
  assert.equal(productHref('', 'seed-lamp'), '/products/seed-lamp')
  assert.equal(productHref('/preview', 'seed-lamp'), '/preview/products/seed-lamp')
  assert.equal(storeHref('', 'seed-gadget-house'), '/shop/seed-gadget-house')
  assert.equal(storeHref('/preview', 'seed-gadget-house'), '/preview/shop/seed-gadget-house')
})

// ── The card ─────────────────────────────────────────────────────────────────

const cardRow = (over = {}) => ({
  id: 'p1', name: 'SEED lamp', slug: 'seed-lamp-9920000001', price: 1200, salePrice: null,
  images: ['/logo.png'], rating: 4.5, reviewCount: 2, isNew: false, isFeatured: false, featuredByAdmin: false,
  brand: null, stock: 7, trackInventory: true, shopId: 'seller-shop',
  shop: { id: 'seller-shop', name: 'SEED Gadget House', slug: 'seed-gadget-house', logo: null, accent: 'plum' },
  ...over,
})

test('a card of a seller\'s product says it cannot be ordered, only with the marketplace on', () => {
  const platformShopIds = ['house']
  assert.equal(toCard(cardRow(), { marketplace: true, tracked: true, platformShopIds }).canOrder, false)
  // The platform's own product, and a product with no shop, carry no such key.
  assert.ok(!('canOrder' in toCard(cardRow({ shopId: 'house' }), { marketplace: true, tracked: true, platformShopIds })))
  assert.ok(!('canOrder' in toCard(cardRow({ shopId: null, shop: null }), { marketplace: true, tracked: true, platformShopIds })))
  // Off: the card is exactly what it was, whatever is passed.
  const off = toCard(cardRow(), { marketplace: false, tracked: true, platformShopIds })
  assert.ok(!('canOrder' in off))
  assert.ok(!('shop' in off))
  // A caller that does not say which shops are the platform's gets no key either.
  assert.ok(!('canOrder' in toCard(cardRow(), { marketplace: true, tracked: true })))
})

test('a card of a selling shop can be ordered: the caller names it beside the platform shops', () => {
  const platformShopIds = ['house']
  // A shop in the selling list carries no key, like the platform's own.
  assert.ok(!('canOrder' in toCard(cardRow(), { marketplace: true, tracked: true, platformShopIds, orderableShopIds: ['seller-shop'] })))
  // Another seller's shop is still marked.
  assert.equal(toCard(cardRow(), { marketplace: true, tracked: true, platformShopIds, orderableShopIds: ['other'] }).canOrder, false)
  // An empty selling list (checkout off) is exactly piece 3.
  assert.deepEqual(
    toCard(cardRow(), { marketplace: true, tracked: true, platformShopIds, orderableShopIds: [] }),
    toCard(cardRow(), { marketplace: true, tracked: true, platformShopIds }),
  )
})

test('every card caller that names the platform shops names the selling shops too', () => {
  for (const file of [
    'src/components/home/NewlyAddedProducts.tsx', 'src/components/home/FeaturedProducts.tsx',
    'src/app/(shop)/deals/page.tsx', 'src/app/(shop)/page.tsx', 'src/components/shop/ProductsListing.tsx',
    'src/components/shop/ProductView.tsx', 'src/components/shop/ShopView.tsx', 'src/lib/catalog/store-sections.ts',
    'src/app/api/follows/products/route.ts',
  ]) {
    const text = src(file)
    // A toCard call's option; the home page's own `platformShopIds: scope?.platformShopIds ?? []` field is not one.
    const named = text.match(/platformShopIds: scope\??\.platformShopIds(?! \?\?)/g) ?? []
    const selling = text.match(/orderableShopIds: scope\??\.sellingShopIds/g) ?? []
    assert.ok(named.length > 0, `${file} names no platform shops`)
    assert.equal(selling.length, named.length, `${file}: every toCard call passes scope.sellingShopIds`)
  }
})

// ── Source: what the public pages must and must not do ───────────────────────

test('no tier name is used by any public shop component', () => {
  for (const file of [
    'src/components/shop/SoldBy.tsx', 'src/components/shop/NotTakingOrders.tsx', 'src/components/shop/ShopLine.tsx',
    'src/components/shop/ProductView.tsx', 'src/components/ui/ProductCard.tsx', 'src/lib/catalog/shop-face.ts',
  ]) {
    const text = src(file)
    assert.doesNotMatch(text, /TIER_LABELS|\btier\b/i, `${file} mentions the tier`)
    for (const label of Object.values(TIER_LABELS)) assert.ok(!text.includes(label), `${file} says "${label}"`)
  }
})

test('the card shows the shop line and the link base only when it is given them', () => {
  const text = src('src/components/ui/ProductCard.tsx')
  assert.match(text, /productHref\(linkBase, p\.slug\)/)
  assert.match(text, /p\.shop !== undefined && <ShopLine/)
})

test('every card surface passes the marketplace from the scope, never a constant', () => {
  for (const file of [
    'src/components/home/NewlyAddedProducts.tsx', 'src/components/home/FeaturedProducts.tsx',
    'src/app/(shop)/deals/page.tsx', 'src/components/shop/ProductsListing.tsx', 'src/components/shop/ProductView.tsx',
  ]) {
    const text = src(file)
    assert.doesNotMatch(text, /toCard\([^)]*marketplace: (true|false)/, `${file} passes a constant`)
    assert.match(text, /marketplace: scope\??\.marketplace/, `${file} does not pass the scope's marketplace`)
  }
})

test('the product page file keeps its caching and hands the body to ProductView', () => {
  const page = src('src/app/(shop)/products/[slug]/page.tsx')
  assert.match(page, /export const revalidate = 300/)
  assert.match(page, /export async function generateStaticParams\(\)/)
  assert.match(page, /export async function generateMetadata\(/)
  assert.match(page, /<ProductView scope=\{scope\} slug=\{slug\} \/>/)
  const view = src('src/components/shop/ProductView.tsx')
  assert.match(view, /export default async function ProductView\(\{ scope, slug, linkBase = '', preview = false \}/)
  // The marketplace keys reach the browser only when the marketplace is on.
  assert.match(view, /\.\.\.\(scope\.marketplace \? \{ marketplace: true/)
})

test('save for later signs in with returnTo and never touches the heart\'s redirect', () => {
  const notice = src('src/components/shop/NotTakingOrders.tsx')
  assert.match(notice, /rememberAction\(/)
  assert.match(notice, /takeAction\(/)
  assert.match(notice, /\/login\?returnTo=\$\{encodeURIComponent\(path\)\}/)
  // The product page's logic lives in useProductDetail since the page was split into blocks.
  const page = src('src/components/product/useProductDetail.ts')
  assert.match(page, /\/login\?next=\$\{encodeURIComponent\(`\/products\/\$\{p\.slug\}`\)\}/)
})

test("a selling shop's state carries its returns and delivery sentences, as text, and only then", () => {
  const sells = {
    returnsLine: 'Sold and delivered by SEED Gadget House. Returns and problems with this item are handled by SEED Gadget House, not Bala Pasa.',
    deliversLine: 'Delivers across Nepal',
  }
  assert.deepEqual(readShopLive({ takingOrders: true, reason: null, followers: 2, following: null, sells }),
    { takingOrders: true, reason: null, followers: 2, following: null, sells })
  // Anything that is not two strings is not read; no other answer gains the key.
  assert.deepEqual(readShopLive({ takingOrders: true, reason: null, followers: 2, following: null, sells: { returnsLine: 3 } }),
    { takingOrders: true, reason: null, followers: 2, following: null })
  assert.equal('sells' in readShopLive({ takingOrders: true, reason: null, followers: 0, following: null }), false)
})

// ── Shop modes: holiday and maintenance ──────────────────────────────────────

import { modeTag } from './shop-face.ts'

const in2027 = new Date('2027-10-08T06:00:00Z')

test('holiday and maintenance are known reasons with their own lines', () => {
  assert.deepEqual(
    readShopLive({ takingOrders: false, reason: 'holiday', until: '2027-10-17', held: false, followers: 2, following: null }),
    { takingOrders: false, reason: 'holiday', followers: 2, following: null, until: '2027-10-17' },
  )
  assert.deepEqual(
    readShopLive({ takingOrders: false, reason: 'maintenance', until: null, held: false, followers: 2, following: true }),
    { takingOrders: false, reason: 'maintenance', followers: 2, following: true },
  )
  assert.equal(notTakingLine('holiday', 'SEED Gadget House', { until: '2027-10-17', now: in2027 }), 'SEED Gadget House is on holiday until Saturday 16 October.')
  assert.equal(notTakingLine('maintenance', 'SEED Gadget House', { now: in2027 }), 'This shop is closed for a short while.')
  const live = readShopLive({ takingOrders: false, reason: 'holiday', until: '2027-10-17', followers: 0 })
  assert.equal(notTakingReason({ live, baked: 'open', preview: false }), 'holiday')
})

test('the holiday line names the last day and never says takes orders again', () => {
  const lines = [
    notTakingLine('holiday', 'SEED Gadget House', { until: '2027-10-17', now: in2027 }),
    notTakingLine('holiday', 'SEED Gadget House', { until: '2027-10-17', beforeHoliday: true, now: in2027 }),
    notTakingLine('holiday', null, { until: '2027-10-17', now: in2027 }),
    notTakingLine('maintenance', 'SEED Gadget House'),
    notTakingLine('maintenance', 'SEED Gadget House', { held: true }),
  ]
  assert.equal(lines[1], 'SEED Gadget House is not taking new orders before its holiday. It is on holiday until Saturday 16 October.')
  assert.equal(lines[2], 'This shop is on holiday until Saturday 16 October.')
  for (const line of lines) assert.doesNotMatch(line, /takes orders again|17 October|tomorrow/)
  // In another year the year is said.
  assert.equal(notTakingLine('holiday', 'SEED Gadget House', { until: '2027-10-17', now: new Date('2026-12-08T06:00:00Z') }), 'SEED Gadget House is on holiday until Saturday 16 October 2027.')
})

test('a held maintenance gives the plain line', () => {
  assert.equal(notTakingLine('maintenance', 'SEED Gadget House', { held: true }), 'This shop is not taking orders right now.')
  assert.deepEqual(
    readShopLive({ takingOrders: false, reason: 'maintenance', held: true, followers: 0, following: null }),
    { takingOrders: false, reason: 'maintenance', followers: 0, following: null, held: true },
  )
  // Only `true` is a hold.
  assert.equal('held' in readShopLive({ takingOrders: false, reason: 'maintenance', held: 'yes', followers: 0 }), false)
})

test('an until that is not a date is ignored', () => {
  for (const until of ['soon', 20271017, null, '2027-10-17T00:00', '']) {
    assert.equal('until' in readShopLive({ takingOrders: false, reason: 'holiday', until, followers: 0 }), false)
  }
  // Then the line is the plain one, never one with a wrong or missing date.
  assert.equal(notTakingLine('holiday', 'SEED Gadget House', { until: null }), 'SEED Gadget House is not taking orders right now.')
  assert.equal(notTakingLine('holiday', 'SEED Gadget House'), 'SEED Gadget House is not taking orders right now.')
  // An open shop carries none of the three.
  assert.deepEqual(readShopLive({ takingOrders: true, reason: null, until: '2027-10-17', held: true, beforeHoliday: true, followers: 0, following: null }),
    { takingOrders: true, reason: null, followers: 0, following: null })
  assert.equal(readShopLive({ takingOrders: false, reason: 'holiday', until: '2027-10-17', beforeHoliday: true, followers: 0 }).beforeHoliday, true)
})

test('an unknown reason still gives the not-open line', () => {
  const live = readShopLive({ takingOrders: false, reason: 'eclipse', until: '2027-10-17', followers: 0 })
  assert.equal(live.reason, 'not-open')
  assert.equal(notTakingLine(live.reason, 'SEED Gadget House', { until: live.until }), 'Ordering from this shop has not opened yet.')
})

test("the follow tag names the holiday's last day in day-and-month form", () => {
  assert.equal(modeTag('holiday', '2027-10-17', in2027), 'On holiday until 16 October')
  assert.equal(modeTag('holiday', '2027-10-17', new Date('2026-12-08T06:00:00Z')), 'On holiday until 16 October 2027')
  assert.equal(modeTag('holiday', null, in2027), NOT_TAKING_TAG)
  assert.equal(modeTag('holiday', 'soon', in2027), NOT_TAKING_TAG)
  for (const reason of ['maintenance', 'limit', 'paused', 'stale', 'busy', 'not-open', null, undefined]) {
    assert.equal(modeTag(reason, '2027-10-17', in2027), NOT_TAKING_TAG)
  }
})

test('coverPictures: the first picture of each product, no repeats, at most four', () => {
  const list = [
    { images: ['/uploads/a.jpg', '/uploads/a2.jpg'] }, { images: [] }, { images: ['/uploads/a.jpg'] },
    { images: ['/uploads/b.jpg'] }, { images: ['  '] }, { images: ['/uploads/c.jpg'] },
    { images: ['/uploads/d.jpg'] }, { images: ['/uploads/e.jpg'] },
  ]
  assert.deepEqual(coverPictures(list), ['/uploads/a.jpg', '/uploads/b.jpg', '/uploads/c.jpg', '/uploads/d.jpg'])
  assert.deepEqual(coverPictures([]), [])
  assert.deepEqual(coverPictures(null), [])
  assert.deepEqual(coverPictures(list, 2), ['/uploads/a.jpg', '/uploads/b.jpg'])
})

test('coverLine: what the shop holds, in plain words', () => {
  assert.equal(coverLine(329, 22), '329 products in 22 categories')
  assert.equal(coverLine(1, 1), '1 product in 1 category')
  assert.equal(coverLine(5, 0), '5 products')
  assert.equal(coverLine(1500, 3), '1,500 products in 3 categories')
  assert.equal(coverLine(0, 4), null)
})
