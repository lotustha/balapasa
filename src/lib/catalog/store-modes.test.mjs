import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { closedForMode } from './store-page.ts'
import { toCard } from './public-product.ts'
import { modeTag, notTakingLine, NOT_TAKING_TAG } from './shop-face.ts'
import { holidayAnnouncement, shopMode, HOLIDAY_ANNOUNCE_DAYS } from './shop-state.ts'

// A shop's holiday and maintenance where a shopper meets them: the store page, the /shops tile,
// the follow and wishlist tags and the header's shop suggestions. The rules are pure; the pages
// are read as source (comments taken out first).

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const nepal = text => new Date(`${text}:00+05:45`)

const row = { id: 'p1', name: 'Lamp', slug: 'lamp', price: 900, salePrice: null, images: [], rating: 0, reviewCount: 0, isNew: false, isFeatured: false, featuredByAdmin: false, brand: null, stock: 4, trackInventory: true, shopId: 'house', shop: null, category: null }

test('the store page of a holiday shop draws no add button', () => {
  assert.equal(closedForMode('holiday'), true)
  assert.equal(closedForMode('maintenance'), true)
  // A shop closed for the day keeps the cards it had.
  for (const reason of ['limit', 'paused', 'stale', 'busy', 'not-open', null, undefined, '']) assert.equal(closedForMode(reason), false, String(reason))
  const base = { marketplace: true, tracked: true, platformShopIds: ['house'], orderableShopIds: [] }
  assert.equal(toCard(row, base).canOrder, undefined)
  assert.equal(toCard(row, { ...base, closedForMode: false }).canOrder, undefined)
  assert.equal(toCard(row, { ...base, closedForMode: true }).canOrder, false)
  // With seller listings off a shop has no mode of its own, and nothing sets the option.
  assert.equal(toCard(row, { marketplace: false, tracked: true }).canOrder, undefined)
  assert.equal(toCard(row, { marketplace: false, tracked: true, closedForMode: true }).canOrder, false)
  const view = src('src/components/shop/ShopView.tsx')
  assert.match(view, /closedForMode: closedForMode\(scope\.closed\[shopId\]\)/)
  // The Marketplace page takes the add button off every card of any closed shop, as it always did.
  assert.match(view, /const held = \(list: CardProduct\[\]\) => closedReason \? list\.map\(p => \(\{ \.\.\.p, canOrder: false as const \}\)\) : list/)
})

test('the announcement shows from 7 days before and not after the start', () => {
  assert.equal(HOLIDAY_ANNOUNCE_DAYS, 7)
  const facts = { holidayStart: '2027-10-06', holidayEnd: '2027-10-16', maintenanceSince: null, maintenanceUntil: null, maintenanceBy: null }
  const line = at => holidayAnnouncement('SEED Gadget House', shopMode(facts, at).upcoming, at)
  assert.equal(line(nepal('2027-09-28T23:59')), null)
  assert.equal(line(nepal('2027-09-29T00:00')), 'SEED Gadget House will be on holiday from Wednesday 6 October to Saturday 16 October.')
  assert.equal(line(nepal('2027-10-05T23:59')), 'SEED Gadget House will be on holiday from Wednesday 6 October to Saturday 16 October.')
  assert.equal(line(nepal('2027-10-06T00:00')), null)
  assert.equal(line(nepal('2027-10-17T00:00')), null)
  // Both shells draw it, from one helper that is silent while seller listings are off and while the notice already says "holiday".
  const view = src('src/components/shop/ShopView.tsx')
  assert.match(src('src/lib/catalog/shops.ts'), /if \(!scope\.marketplace \|\| closedReason === 'holiday'\) return null/)
  assert.equal(view.split('await upcomingHoliday(scope, shop, closedReason, now)').length - 1, 2)
  assert.match(view, /\{announcement && \(\s*<p data-holiday-announcement/)
  assert.match(view, /announcement=\{announcement\}/)
  assert.match(src('src/components/shop/StoreFront.tsx'), /\{p\.announcement && \(\s*<div className="mk-wrap mk-sf-notice">\s*<p data-holiday-announcement/)
})

test('the store page notice names the holiday\'s last day in both shells', () => {
  const view = src('src/components/shop/ShopView.tsx')
  const call = 'notTakingLine(closedReason, shop.name, { until: taking?.until, held: taking?.held, beforeHoliday: taking?.beforeHoliday, now })'
  assert.equal(view.split(call).length - 1, 2)
  assert.match(src('src/components/shop/StoreFront.tsx'), /\{p\.closedLine \?\? notTakingLine\(p\.closedReason as NotTakingReason, shop\.name\)\}/)
  const now = nepal('2027-10-08T10:00')
  assert.equal(notTakingLine('holiday', 'SEED Gadget House', { until: '2027-10-17', now }), 'SEED Gadget House is on holiday until Saturday 16 October.')
  assert.equal(notTakingLine('maintenance', 'SEED Gadget House', { held: false, now }), 'This shop is closed for a short while.')
  assert.equal(notTakingLine('maintenance', 'SEED Gadget House', { held: true, now }), 'This shop is not taking orders right now.')
  // The product page's notice gets the same facts from the shop's state route.
  assert.match(src('src/components/product/useProductDetail.ts'), /\{ until: shopLive\.until \?\? null, held: shopLive\.held === true, beforeHoliday: shopLive\.beforeHoliday === true \}/)
  assert.equal(src('src/components/shop/NotTakingOrders.tsx').split('notTakingLine(reason, shopName, extra)').length - 1, 2)
  assert.match(src('src/components/product/BuyBlock.tsx'), /extra=\{notTakingExtra\}/)
  assert.match(src('src/components/product/MarketProductDetail.tsx'), /extra=\{d\.notTakingExtra\}/)
})

test('the tile chip for a holiday names its last day', () => {
  const now = nepal('2027-10-08T10:00')
  assert.equal(modeTag('holiday', '2027-10-17', now), 'On holiday until 16 October')
  assert.equal(modeTag('maintenance', null, now), NOT_TAKING_TAG)
  assert.equal(modeTag(undefined, undefined, now), NOT_TAKING_TAG)
  // The /shops tile: only a holiday changes its words.
  assert.match(src('src/app/(shop)/shops/page.tsx'), /\.\.\.\(taking\?\.reason === 'holiday' \? \{ closedTag: modeTag\('holiday', taking\.until, new Date\(\)\) \} : \{\}\)/)
  assert.match(src('src/components/shop/ShopTileFull.tsx'), /\{full\.closedTag \?\? NOT_TAKING_TITLE\}/)
  // The follow tag, the saved product's tag and the header's shop suggestion.
  assert.match(src('src/components/market/AccountFollowing.tsx'), /\{modeTag\(shop\.reason, shop\.until, new Date\(\)\)\}/)
  assert.match(src('src/app/(shop)/account/following/page.tsx'), /\{modeTag\(shop\.reason, shop\.until, new Date\(\)\)\}/)
  assert.match(src('src/components/market/AccountWishlist.tsx'), /\{modeTag\(p\.closedReason, p\.until, new Date\(\)\)\}/)
  assert.match(src('src/app/(shop)/account/wishlist/page.tsx'), /\{modeTag\(p\.closedReason, p\.until, new Date\(\)\)\}/)
  assert.match(src('src/components/market/SearchBox.tsx'), /s\.closedReason \? modeTag\(s\.closedReason, s\.until, new Date\(\)\) : countText\(s\.productCount, 'product'\)/)
})

test('the wishlist route and searchPublicShops return until', () => {
  const wishlist = src('src/app/api/wishlist/route.ts')
  assert.match(wishlist, /const taking = shopTaking\(scope, p\.shopId \?\? scope\.houseShopId \?\? ''\)/)
  // Only a product of a shop in a mode gains the two keys: with no mode set the answer is unchanged.
  assert.match(wishlist, /taking && \(taking\.reason === 'holiday' \|\| taking\.reason === 'maintenance'\)\s*\? \{ \.\.\.out, closedReason: taking\.reason, until: taking\.until \?\? null \}\s*: out/)
  const shops = src('src/lib/catalog/shops.ts')
  assert.match(shops, /closedReason: taking && !taking\.takingOrders \? \(taking\.reason \?\? 'not-open'\) : null, until: taking\?\.until \?\? null/)
  assert.match(shops, /return withTaking\(scope, await orderedShops\(\{ id: \{ in: scope\.pageShopIds \} \}, scope\.pageShopIds, opts\)\)/)
  assert.match(shops, /return withTaking\(scope, await orderedShops\(\{ id: \{ in: ids \} \}, ids, \{ take: opts\.take \}\)\)/)
  // The header's suggestions: the two keys only for a shop in a mode.
  assert.match(src('src/app/api/shops/route.ts'), /\.\.\.\(s\.closedReason === 'holiday' \|\| s\.closedReason === 'maintenance' \? \{ closedReason: s\.closedReason, until: s\.until \} : \{\}\)/)
})
