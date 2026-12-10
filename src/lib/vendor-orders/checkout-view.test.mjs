import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  groupCart, hasSellerItems, houseSelection, summaryPackages, payLine, placeLabel, newCheckoutKey, money, packageLineText,
  sellerLineKey, packageItems, blockedRows,
} from './checkout-view.ts'
import { validCheckoutKey, returnsLine } from './split.ts'
import { cartNotice, ORDERING_NOT_OPEN } from '../catalog/shop-state.ts'

const line = (id, price = 100, quantity = 1) => ({ id, name: `Item ${id}`, price, quantity })
const shop = (id, name) => ({ id, name, slug: `seed-${id}` })
const ok = (s = null) => ({ active: true, shop: s })

test('a cart of house items is one group with no seller name', () => {
  const items = [line('a'), line('b')]
  const groups = groupCart(items, { a: ok(), b: ok() })
  assert.equal(groups.length, 1)
  assert.equal(groups[0].key, 'house')
  assert.equal(groups[0].shopName, null)
  assert.equal(groups[0].slug, null)
  assert.deepEqual(groups[0].items, items)
  assert.equal(groups[0].notice, null)
  assert.equal(hasSellerItems(groups), false)
})

test('house items come first, then sellers by name', () => {
  const zed = shop('s1', 'Zed Kitchen'), alpha = shop('s2', 'Alpha Gadgets')
  const items = [line('z1'), line('h1'), line('a1'), line('z2'), line('h2')]
  const groups = groupCart(items, { z1: ok(zed), h1: ok(), a1: ok(alpha), z2: ok(zed), h2: ok(null) })
  assert.deepEqual(groups.map(g => g.key), ['house', 's2', 's1'])
  assert.deepEqual(groups.map(g => g.shopName), [null, 'Alpha Gadgets', 'Zed Kitchen'])
  assert.deepEqual(groups[0].items.map(i => i.id), ['h1', 'h2'])
  assert.deepEqual(groups[2].items.map(i => i.id), ['z1', 'z2'])
  assert.equal(groups[1].slug, 'seed-s2')
  assert.equal(hasSellerItems(groups), true)
})

test('an item of a busy shop carries the right-now sentence', () => {
  const s = shop('s1', 'Seed Gadget House')
  const v = { active: false, shop: s, reason: 'busy', shopName: 'Seed Gadget House' }
  const [g] = groupCart([line('x')], { x: v })
  assert.equal(g.notice, cartNotice(v))
  assert.match(g.notice, /^Seed Gadget House is not taking orders right now\. Remove its items to check out the rest, or try again later\.$/)
  assert.equal(hasSellerItems([g]), true, 'a busy seller still makes the grouped cart, so its notice shows')
  // The other two sentences are shop-state's too, word for word.
  const closed = { active: false, shop: s, reason: 'closed', shopName: 'Seed Gadget House' }
  assert.equal(groupCart([line('x')], { x: closed })[0].notice, cartNotice(closed))
  const notOpen = { active: false, shop: s, reason: 'not-open', shopName: 'Seed Gadget House' }
  const [n] = groupCart([line('x')], { x: notOpen })
  assert.equal(n.notice, ORDERING_NOT_OPEN)
  assert.equal(hasSellerItems([n]), false, "a shop that does not sell here leaves piece 3's cart as it is")
  assert.equal(groupCart([line('x')], { x: { active: false, shop: s, reason: 'busy' } })[0].notice, cartNotice({ reason: 'busy' }))
})

test('an old cart line with no shop is grouped by what the server says, not by what it stored', () => {
  const s = shop('s9', 'Seed Books')
  // A line saved before sellers existed, and one that claims a shop it no longer belongs to.
  const items = [{ ...line('old'), shopId: undefined }, { ...line('moved'), shopId: 's9', shopName: 'Seed Books' }]
  const groups = groupCart(items, { old: ok(s), moved: ok(null) })
  assert.deepEqual(groups.map(g => [g.key, g.items.map(i => i.id)]), [['house', ['moved']], ['s9', ['old']]])
  // Before the server answers, everything is Bala Pasa's: today's cart is drawn.
  assert.deepEqual(groupCart(items, {}).map(g => g.key), ['house'])
})

test('one package reads Place order, three read Place 3 orders', () => {
  assert.equal(placeLabel(1), 'Place order')
  assert.equal(placeLabel(3), 'Place 3 orders')
  assert.equal(placeLabel(2), 'Place 2 orders')
})

test("the pay line lists each package's cash", () => {
  assert.equal(payLine([{ total: 570 }, { total: 2400 }], 1200), 'NPR 1,200 + NPR 570 + NPR 2,400')
  assert.equal(payLine([{ total: 570 }], null), 'NPR 570')
  assert.equal(payLine([{ total: null }], 1200), 'NPR 1,200 + to be confirmed')
  assert.equal(money(12345.4), 'NPR 12,345')
})

test('a checkout key has at least 16 characters and passes validCheckoutKey', () => {
  const k = newCheckoutKey(() => 'f47ac10b-58cc-4372-a567-0e02b2c3d479')
  assert.ok(k.length >= 16 && k.length <= 64)
  assert.equal(validCheckoutKey(k), k)
  // Characters a key may not hold are dropped, and short random text is topped up.
  const short = newCheckoutKey(() => 'ab$c!')
  assert.equal(validCheckoutKey(short), short)
  assert.ok(short.length >= 16)
  assert.notEqual(newCheckoutKey(() => Math.random().toString(36)), newCheckoutKey(() => Math.random().toString(36)))
  assert.throws(() => newCheckoutKey(() => ''))
})

test('with no seller package the house selection is the very array passed in', () => {
  const items = [line('a'), line('b')]
  for (const quote of [null, { packages: [] }, { packages: [{ key: 'house', itemIds: ['a', 'b'] }] }]) {
    const r = houseSelection(items, quote)
    assert.equal(r.houseItems, items)
    assert.equal(r.hasSeller, false)
  }
})

test("with a seller package the house selection holds the house package's items only", () => {
  const items = [line('h1'), { ...line('h1'), variantId: 'v2' }, line('s1'), line('h2')]
  const r = houseSelection(items, { packages: [{ key: 'house', itemIds: ['h1', 'h2'] }, { key: 'shop1', itemIds: ['s1'] }] })
  assert.equal(r.hasSeller, true)
  assert.deepEqual(r.houseItems.map(i => [i.id, i.variantId ?? null]), [['h1', null], ['h1', 'v2'], ['h2', null]])
  // A seller-only checkout: no house items at all.
  const only = houseSelection([line('s1')], { packages: [{ key: 'shop1', itemIds: ['s1'] }] })
  assert.deepEqual(only, { houseItems: [], hasSeller: true })
})

test("a seller line the quote blocked is never measured as Bala Pasa's", () => {
  // Every seller of the cart busy: no seller package, but the blocked lines are not the house's.
  const items = [line('h1'), line('s1'), line('s2')]
  const r = houseSelection(items, { packages: [{ key: 'house', itemIds: ['h1'] }], blocked: [{ id: 's1' }, { id: 's2' }] })
  assert.equal(r.hasSeller, false)
  assert.deepEqual(r.houseItems.map(i => i.id), ['h1'])
  // Nothing blocked: still the very array.
  assert.equal(houseSelection(items, { packages: [{ key: 'house', itemIds: ['h1', 's1', 's2'] }], blocked: [] }).houseItems, items)
})

// The cart's own key (CartContext's cartLineKey), as the page passes it in.
const cartKey = i => `${i.variantId ? `${i.id}:${i.variantId}` : i.id}${i.offerId ? `@${i.offerId}` : ''}`

test('a seller line key tells a product from its own shop and from an offer apart, and ignores the variant', () => {
  assert.equal(sellerLineKey({ id: 'x' }), 'x')
  assert.equal(sellerLineKey({ id: 'x', offerId: null }), 'x')
  assert.equal(sellerLineKey({ id: 'x', offerId: 'o1' }), 'x@o1')
  assert.equal(sellerLineKey({ id: 'x', variantId: 'v1', offerId: 'o1' }), 'x@o1')
})

test("the offer's shop closed: the blocked offer line is not Bala Pasa's, and Remove takes only it", () => {
  // X from TrendWave (a seller, open) and X from Bala Pasa's offer O (closed).
  const own = line('x', 500), offer = { ...line('x', 450), offerId: 'o' }
  const items = [own, offer, line('h1')]
  const quote = {
    packages: [
      { key: 'house', itemIds: ['h1'], lineKeys: ['h1'] },
      { key: 'tw', itemIds: ['x'], lineKeys: ['x'] },
    ],
    blocked: [{ id: 'x', shopName: 'Bala Pasa', message: 'Bala Pasa is not taking orders today.', offerId: 'o' }],
  }
  assert.deepEqual(houseSelection(items, quote).houseItems, [items[2]])
  assert.deepEqual(packageItems(items, quote.packages[1]), [own])
  const rows = blockedRows(quote.blocked, items, cartKey)
  assert.deepEqual(rows.map(r => [r.id, r.lines]), [['x@o', ['x@o']]])
})

test("the product's own shop closed: Remove takes its lines, never the open offer's", () => {
  const items = [line('x', 500), { ...line('x', 500), variantId: 'v2' }, { ...line('x', 450), offerId: 'o' }]
  const quote = {
    packages: [{ key: 'house', itemIds: ['x'], lineKeys: ['x@o'] }],
    blocked: [{ id: 'x', shopName: 'TrendWave', message: 'TrendWave is not taking orders today.' }],
  }
  // The house package is the offer line only, though the blocked product shares its id.
  assert.deepEqual(houseSelection(items, quote).houseItems, [items[2]])
  const rows = blockedRows(quote.blocked, items, cartKey)
  assert.deepEqual(rows.map(r => [r.id, r.lines]), [['x', ['x', 'x:v2']]])
  // One row per seller line, however many options of it were blocked.
  assert.equal(blockedRows([...quote.blocked, ...quote.blocked], items, cartKey).length, 1)
})

test('the summary counts units by seller line when the quote sends line keys', () => {
  const pk = (key, shop, itemIds, lineKeys) => ({
    key, packageNo: 1, packageCount: 2, shop, itemIds, lineKeys, subtotal: 0,
    deliveryCharge: null, freeDeliveryOver: null, total: null, cashOnDelivery: true, returnsLine: null,
  })
  const items = [line('x', 500, 2), { ...line('x', 450, 3), offerId: 'o' }]
  const rows = summaryPackages([pk('house', null, ['x'], ['x@o']), pk('tw', shop('tw', 'TrendWave'), ['x'], ['x'])], items, 'Bala Pasa', { deliveryCharge: null, total: null })
  assert.deepEqual(rows.map(r => r.units), [3, 2])
  // An answer without line keys is matched by product id, as before.
  assert.deepEqual(packageItems([line('a'), line('b')], { itemIds: ['a'] }).map(i => i.id), ['a'])
})

test('every seller package of the summary carries the returns sentence, and the house package does not', () => {
  const pk = (no, s, ids, subtotal, charge, freeOver = null) => ({
    key: s ? s.id : 'house', packageNo: no, packageCount: 3, shop: s, itemIds: ids, subtotal,
    deliveryCharge: s ? charge : null, freeDeliveryOver: freeOver, total: s && charge !== null ? subtotal + charge : null,
    cashOnDelivery: true, returnsLine: s ? returnsLine(s.name) : null,
  })
  const g = shop('g', 'Gadget House'), b = shop('b', 'Seed Books')
  const packages = [pk(1, null, ['h1', 'h2'], 1150), pk(2, g, ['g1'], 450, 120), pk(3, b, ['b1'], 2400, 0, 2000)]
  const items = [line('h1', 850), line('h2', 150, 2), line('g1', 450), line('b1', 1200, 2)]
  const rows = summaryPackages(packages, items, 'Bala Pasa', { deliveryCharge: 100, total: 1200 })
  assert.deepEqual(rows.map(r => r.title), ['Package 1 of 3 · Bala Pasa', 'Package 2 of 3 · Sold by Gadget House', 'Package 3 of 3 · Sold by Seed Books'])
  assert.equal(rows[0].returnsLine, null)
  assert.equal(rows[1].returnsLine, returnsLine('Gadget House'))
  assert.equal(rows[2].returnsLine, returnsLine('Seed Books'))
  assert.deepEqual(rows.map(r => r.units), [3, 1, 2])
  assert.deepEqual(rows.map(r => r.total), [1200, 570, 2400])
  assert.deepEqual(rows.map(r => r.deliveryCharge), [100, 120, 0])
  assert.deepEqual(rows.map(r => r.freeOver), [null, null, 2000])
})

// ── The checkout computes what the server computes ─────────────────────────────────────────

const client = readFileSync(fileURLToPath(new URL('../../app/(shop)/checkout/CheckoutClient.tsx', import.meta.url)), 'utf8').replace(/\r\n/g, '\n')

/** The text of the first `{ ... }` or `( ... )` that opens after `marker`. */
function block(marker, open = '{') {
  const at = client.indexOf(marker)
  assert.ok(at >= 0, `CheckoutClient.tsx still has ${marker}`)
  const close = open === '{' ? '}' : ')'
  const start = client.indexOf(open, at + marker.length - 1)
  let depth = 0
  for (let i = start; i < client.length; i++) {
    if (client[i] === open) depth++
    else if (client[i] === close && --depth === 0) return client.slice(start, i + 1)
  }
  return client.slice(start)
}
/** The text of a `const name = ...` up to the end of its line. */
function constLine(name) {
  const m = client.match(new RegExp(`const ${name}\\s*=[^\\n]*`))
  assert.ok(m, `CheckoutClient.tsx still declares ${name}`)
  return m[0]
}
const bare = (text, word) => new RegExp(`(?<![\\w.])${word}(?![\\w])`).test(text.replace(/house\w*/gi, ''))

test('the coupon call, the automatic discount, the delivery charge, the store-credit cap and the posted subtotal read the house figures', () => {
  // 1. The body of the coupon call to /api/coupons/validate.
  const coupon = block("fetch('/api/coupons/validate'", '(')
  assert.ok(!bare(coupon, 'subtotal') || /subtotal:\s*houseSubtotal/.test(coupon), 'the coupon call sends houseSubtotal')
  assert.match(coupon, /subtotal:\s*houseSubtotal/)
  assert.match(coupon, /houseItems\.map/)
  assert.ok(!/(?<![\w.])items\.map/.test(coupon), 'the coupon call does not send the whole cart')
  // 2. The automatic discount rules.
  const auto = block('orderDiscount: autoDiscount } = (', '(')
  assert.ok(!bare(auto, 'subtotal'), 'the automatic discount reads houseSubtotal only')
  assert.match(auto, /houseSubtotal >= r\.minOrder/)
  // 3 and 4. The delivery charge: the chosen quote's finalCharge, which /api/shipping/quote works out
  // from the house package alone (free delivery, threshold, subsidy). No browser-side threshold
  // maths and no coverage call any more (Task 13 of the delivery-partner plan).
  assert.match(constLine('deliveryCharge'), /hasHouse && selectedOption \? Math\.max\(0, selectedOption\.finalCharge\) : 0/)
  assert.ok(!client.includes("fetch('/api/shipping/coverage'"), 'the checkout no longer prices delivery through coverage')
  assert.ok(!/const (freeByThreshold|proratedFactor|nonFreeSubtotal)\b/.test(client), 'no client-side free-delivery maths')
  assert.match(block("fetch('/api/orders'", '('), /quoteToken:\s*selectedOption\.token/)
  // 5. The store-credit cap: the total it is capped at is built from the house figures.
  assert.ok(!bare(constLine('totalBeforeGiftCard'), 'subtotal'))
  assert.match(constLine('totalBeforeGiftCard'), /houseSubtotal \+ deliveryCharge/)
  assert.match(constLine('storeCreditUsed') + client.slice(client.indexOf('const storeCreditUsed')).split('\n').slice(0, 3).join('\n'), /Math\.min\(storeCreditBalance, totalAfterGiftCard\)/)
  // 6. The subtotal posted to /api/orders.
  const order = block("fetch('/api/orders'", '(')
  assert.match(order, /subtotal:\s*houseSubtotal/)
  assert.ok(!/[{,]\s*subtotal\s*[,}]/.test(order), 'the order body does not post the whole-cart subtotal')
  assert.match(order, /split:\s*1/)
  assert.match(order, /checkoutKey/)
})

test("an order card's package line names the package and its seller, and a lone order has none", () => {
  assert.equal(packageLineText({ packageNo: 2, packageCount: 3, shopId: 's1', shopName: 'Gadget House' }), 'Package 2 of 3 · Sold by Gadget House')
  assert.equal(packageLineText({ packageNo: 1, packageCount: 3, shopId: null, shopName: null }), 'Package 1 of 3 · Bala Pasa')
  assert.equal(packageLineText({ packageNo: null, packageCount: null, shopId: null }), null)
  assert.equal(packageLineText({ packageNo: 1, packageCount: 1, shopId: 's1', shopName: null }), 'Package 1 of 1 · Sold by the seller')
})
