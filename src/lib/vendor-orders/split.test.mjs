import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  planSplit, numbered, splitRefusal, samePackages, validCheckoutKey, vendorOrderPrefix,
  CODE_ALPHABET, vendorOrderCode, vendorOrderId, cartHash, returnsLine,
  VENDOR_ITEMS_NEED_UPDATE_TEXT, replayOf, phoneDigits, houseTotalChanged,
} from './split.ts'
import { ITEM_UNAVAILABLE } from '../catalog/shop-state.ts'

const sha = s => createHash('sha256').update(s).digest('hex')
const line = (id, shopId, price, quantity = 1) => ({ id, shopId, price, quantity })
const PLATFORM = ['shop-house', 'shop-house-2']
const NAMES = { 'shop-b': 'Bravo Gadgets', 'shop-a': 'Alpha Kitchen', 'shop-c': 'Alpha Kitchen' }
// The same rounding priceOrderLines uses.
const cartSubtotal = lines => Math.round(lines.reduce((s, l) => s + l.price * l.quantity, 0) * 100) / 100

test('a cart of house products is one house package holding the same array', () => {
  const lines = [line('p1', null, 199.99, 3), line('p2', 'shop-house', 0.1, 7)]
  const split = planSplit(lines, PLATFORM, NAMES)
  assert.equal(split.vendor.length, 0)
  assert.equal(split.house.lines, lines)
  assert.equal(split.house.key, 'house')
  assert.equal(split.house.shopId, null)
  assert.equal(split.house.subtotal, cartSubtotal(lines))
})

test('products of two platform shops and of no shop are one house package', () => {
  const split = planSplit([line('p1', 'shop-house', 100), line('p2', null, 50), line('p3', 'shop-house-2', 25)], PLATFORM, NAMES)
  assert.equal(split.vendor.length, 0)
  assert.deepEqual(split.house.lines.map(l => l.id), ['p1', 'p2', 'p3'])
  assert.equal(split.house.subtotal, 175)
})

test('two sellers make two packages ordered by shop name', () => {
  const split = planSplit([line('p1', 'shop-b', 100), line('p2', 'shop-a', 50), line('p3', 'shop-b', 10, 2)], PLATFORM, NAMES)
  assert.equal(split.house, null)
  assert.deepEqual(split.vendor.map(p => [p.key, p.shopId, p.shopName, p.subtotal]), [
    ['shop-a', 'shop-a', 'Alpha Kitchen', 50],
    ['shop-b', 'shop-b', 'Bravo Gadgets', 120],
  ])
  assert.deepEqual(split.vendor[1].lines.map(l => l.id), ['p1', 'p3'])
})

test('two shops of the same name are ordered by id', () => {
  const split = planSplit([line('p1', 'shop-c', 1), line('p2', 'shop-a', 1)], PLATFORM, NAMES)
  assert.deepEqual(split.vendor.map(p => p.shopId), ['shop-a', 'shop-c'])
})

test('the house package is number 1 of 3', () => {
  const n = numbered(planSplit([line('p1', 'shop-b', 1), line('p2', null, 1), line('p3', 'shop-a', 1)], PLATFORM, NAMES))
  assert.deepEqual(n.map(x => [x.pkg.key, x.packageNo, x.packageCount]), [['house', 1, 3], ['shop-a', 2, 3], ['shop-b', 3, 3]])
})

test('a seller-only cart has no house package and numbers from 1', () => {
  const n = numbered(planSplit([line('p1', 'shop-b', 1), line('p3', 'shop-a', 1)], PLATFORM, NAMES))
  assert.deepEqual(n.map(x => [x.pkg.key, x.packageNo, x.packageCount]), [['shop-a', 1, 2], ['shop-b', 2, 2]])
})

test("subtotals add up to the cart's subtotal", () => {
  const lines = [line('p1', 'shop-b', 333.33, 3), line('p2', null, 0.07, 9), line('p3', 'shop-a', 1499, 1), line('p4', 'shop-house', 12.5, 2)]
  const split = planSplit(lines, PLATFORM, NAMES)
  const sum = split.house.subtotal + split.vendor.reduce((s, p) => s + p.subtotal, 0)
  assert.ok(Math.abs(sum - cartSubtotal(lines)) < 0.005)
  assert.equal(split.house.subtotal, cartSubtotal([lines[1], lines[3]]))
})

test("without the marker and with checkout off the refusal is today's sentence with no code", () => {
  const r = splitRefusal({ vendorPackages: 1, clientSplit: false, checkout: false, paymentMethod: 'COD' })
  assert.deepEqual(r, { status: 409, error: ITEM_UNAVAILABLE })
  assert.equal('code' in r, false)
})

test('without the marker and with checkout on the refusal carries the code VENDOR_ITEMS_NEED_UPDATE and sends the customer to the website', () => {
  const r = splitRefusal({ vendorPackages: 2, clientSplit: false, checkout: true, paymentMethod: 'COD' })
  assert.deepEqual(r, { status: 409, code: 'VENDOR_ITEMS_NEED_UPDATE', error: 'Some items are sold by other sellers and can be ordered on the website. Remove them to order the rest.' })
  assert.equal(r.error, VENDOR_ITEMS_NEED_UPDATE_TEXT)
})

test('the refusal for an unmarked caller names the website and not an app update', () => {
  const r = splitRefusal({ vendorPackages: 1, clientSplit: false, checkout: true, paymentMethod: 'ESEWA' })
  assert.match(r.error, /website/)
  assert.doesNotMatch(r.error, /\bapp\b|update/i)
})

test('with the marker, eSewa and a seller package is refused as cash only', () => {
  for (const paymentMethod of ['ESEWA', 'KHALTI', '', 'cod']) {
    const r = splitRefusal({ vendorPackages: 1, clientSplit: true, checkout: true, paymentMethod })
    assert.equal(r.status, 409)
    assert.equal(r.code, 'VENDOR_COD_ONLY')
    assert.equal(r.error, "Items from other sellers are cash on delivery. Choose cash on delivery, or check out Bala Pasa's items on their own to pay online.")
  }
})

test('with the marker, cash on delivery and a seller package is not refused', () => {
  assert.equal(splitRefusal({ vendorPackages: 3, clientSplit: true, checkout: true, paymentMethod: 'COD' }), null)
})

test('a house-only cart is never refused, marker or not, whatever the method', () => {
  for (const clientSplit of [true, false]) for (const checkout of [true, false]) for (const paymentMethod of ['COD', 'ESEWA', 'KHALTI']) {
    assert.equal(splitRefusal({ vendorPackages: 0, clientSplit, checkout, paymentMethod }), null)
  }
})

test('packages sent by the browser match only when shop, charge and total all match', () => {
  const computed = { houseTotal: 500, vendor: [{ shopId: 'a', deliveryCharge: 100, total: 600 }, { shopId: 'b', deliveryCharge: 0, total: 900 }] }
  const sent = (over = {}) => ({ houseTotal: 500, vendor: [{ shopId: 'b', deliveryCharge: 0, total: 900 }, { shopId: 'a', deliveryCharge: 100, total: 600 }], ...over })
  assert.equal(samePackages(sent(), computed), true)
  assert.equal(samePackages(sent({ vendor: [{ shopId: 'b', deliveryCharge: 0, total: 900 }, { shopId: 'c', deliveryCharge: 100, total: 600 }] }), computed), false)
  assert.equal(samePackages(sent({ vendor: [{ shopId: 'b', deliveryCharge: 0, total: 900 }, { shopId: 'a', deliveryCharge: 0, total: 600 }] }), computed), false)
  assert.equal(samePackages(sent({ vendor: [{ shopId: 'b', deliveryCharge: 0, total: 900 }, { shopId: 'a', deliveryCharge: 100, total: 601 }] }), computed), false)
  assert.equal(samePackages(sent({ vendor: [{ shopId: 'b', deliveryCharge: 0, total: 900 }] }), computed), false)
  assert.equal(samePackages(sent({ vendor: [...sent().vendor, { shopId: 'a', deliveryCharge: 100, total: 600 }] }), computed), false)
  assert.equal(samePackages(sent({ vendor: [{ shopId: 'b', deliveryCharge: 0, total: 900 }, { shopId: 'b', deliveryCharge: 0, total: 900 }] }), computed), false)
  assert.equal(samePackages(null, computed), false)
  assert.equal(samePackages({ houseTotal: 500 }, computed), false)
  assert.equal(samePackages(sent({ vendor: [{ shopId: 'b', deliveryCharge: '0', total: 900 }, { shopId: 'a', deliveryCharge: 100, total: 600 }] }), computed), false)
})

test('a house total that differs by more than a rupee is a change, and a missing one matches only when there is no house package', () => {
  const vendor = [{ shopId: 'a', deliveryCharge: 100, total: 600 }]
  assert.equal(samePackages({ houseTotal: 1001, vendor }, { houseTotal: 1000, vendor }), true)
  assert.equal(samePackages({ houseTotal: 999.2, vendor }, { houseTotal: 1000, vendor }), true)
  assert.equal(samePackages({ houseTotal: 1001.5, vendor }, { houseTotal: 1000, vendor }), false)
  assert.equal(samePackages({ houseTotal: null, vendor }, { houseTotal: 1000, vendor }), false)
  assert.equal(samePackages({ vendor }, { houseTotal: 1000, vendor }), false)
  assert.equal(samePackages({ houseTotal: null, vendor }, { houseTotal: null, vendor }), true)
  assert.equal(samePackages({ vendor }, { houseTotal: null, vendor }), true)
  assert.equal(samePackages({ houseTotal: 0, vendor }, { houseTotal: null, vendor }), false)
})

test('a checkout key with a space or under 16 characters is null', () => {
  assert.equal(validCheckoutKey('abcdefghij klmnop'), null)
  assert.equal(validCheckoutKey('abcdefghijklmno'), null)
  assert.equal(validCheckoutKey('a'.repeat(65)), null)
  assert.equal(validCheckoutKey(1234567890123456), null)
  assert.equal(validCheckoutKey(undefined), null)
  assert.equal(validCheckoutKey('abcdefghijklmno/'), null)
  assert.equal(validCheckoutKey('abcdefgh_IJKL-09'), 'abcdefgh_IJKL-09')
  assert.equal(validCheckoutKey('a'.repeat(64)), 'a'.repeat(64))
})

test('the prefix for seed-gadget-house under BP is BPSSEED', () => {
  assert.equal(vendorOrderPrefix('BP', 'seed-gadget-house'), 'BPSSEED')
  assert.equal(vendorOrderPrefix('BP', 'k2-gear'), 'BPSK2GE')
  assert.equal(vendorOrderPrefix('BP', 'ab'), 'BPSAB')
})

test('a vendor order code is the prefix, a dash and six characters with no 0, 1, I or O', () => {
  assert.equal(CODE_ALPHABET, '23456789ABCDEFGHJKLMNPQRSTUVWXYZ')
  assert.equal(CODE_ALPHABET.length, 32)
  assert.doesNotMatch(CODE_ALPHABET, /[01IO]/)
  let asked = 0
  const code = vendorOrderCode('BPSSEED', n => { asked = n; return Uint8Array.from([0, 31, 32, 255, 9, 100]) })
  assert.equal(asked, 6)
  assert.equal(code, 'BPSSEED-2Z2ZB6')
  for (let i = 0; i < 200; i++) {
    const c = vendorOrderCode('BPSGADG', n => Uint8Array.from({ length: n }, () => Math.floor(Math.random() * 256)))
    assert.match(c, /^BPSGADG-[2-9A-HJ-NP-Z]{6}$/)
  }
})

test('the same checkout key and shop give the same order id, another shop another id', () => {
  const a = vendorOrderId('key-0123456789abcdef', 'shop-a', sha)
  assert.equal(a, vendorOrderId('key-0123456789abcdef', 'shop-a', sha))
  assert.equal(a, 'vo_' + sha('key-0123456789abcdef:shop-a').slice(0, 24))
  assert.match(a, /^vo_[0-9a-f]{24}$/)
  assert.notEqual(a, vendorOrderId('key-0123456789abcdef', 'shop-b', sha))
  assert.notEqual(a, vendorOrderId('key-0123456789abcdeg', 'shop-a', sha))
})

test('the cart hash ignores line order and changes with a quantity or the phone', () => {
  const lines = [{ id: 'p1', variantId: 'v1', quantity: 2 }, { id: 'p2', quantity: 1 }, { id: 'p3', variantId: null, quantity: 4 }]
  const h = cartHash(lines, '9800000010', sha)
  assert.equal(h, cartHash([lines[2], lines[0], lines[1]], '9800000010', sha))
  assert.notEqual(h, cartHash([{ ...lines[0], quantity: 3 }, lines[1], lines[2]], '9800000010', sha))
  assert.notEqual(h, cartHash(lines, '9800000011', sha))
  assert.notEqual(h, cartHash([{ ...lines[0], variantId: 'v2' }, lines[1], lines[2]], '9800000010', sha))
  // A missing variant and a null one are the same line.
  assert.equal(cartHash([{ id: 'p2', variantId: null, quantity: 1 }], '1', sha), cartHash([{ id: 'p2', quantity: 1 }], '1', sha))
})

test('the returns sentence names the shop twice and Bala Pasa once', () => {
  const s = returnsLine('SEED Gadget House')
  assert.equal(s, 'Sold and delivered by SEED Gadget House. Returns and problems with this item are handled by SEED Gadget House, not Bala Pasa.')
  assert.equal(s.split('SEED Gadget House').length - 1, 2)
  assert.equal(s.split('Bala Pasa').length - 1, 1)
})

// ── Task 8: what a checkout key already placed ──────────────────────────────
const row = (o) => ({ id: 'o1', order_code: null, shop_id: null, shop_name: null, package_no: 1, package_count: 2, delivery_charge: 150, total: 1150, phone: '9800000010', cart_hash: null, ...o })

test('no rows for a checkout key is nothing placed', () => {
  assert.equal(replayOf([], '9800000010', 'h1'), null)
})

test('a replay needs every row on the same phone and every seller row on the same cart', () => {
  const rows = [
    row({}),
    row({ id: 'vo_a', shop_id: 's1', shop_name: 'SEED Gadget House', package_no: 2, delivery_charge: 100, total: 600, phone: '+977-980-0000010', cart_hash: 'h1' }),
  ]
  const r = replayOf(rows, '9800000010', 'h1')
  assert.ok(r && 'placed' in r)
  assert.deepEqual(r.placed.map(p => [p.orderId, p.shopId, p.packageNo, p.packageCount, p.total]), [['o1', null, 1, 2, 1150], ['vo_a', 's1', 2, 2, 600]])
  assert.equal(r.placed[1].shopName, 'SEED Gadget House')
})

test('rows with another phone or another cart are a reused key, never a false placed', () => {
  const rows = [row({ id: 'vo_a', shop_id: 's1', cart_hash: 'h1' })]
  assert.deepEqual(replayOf(rows, '9800000011', 'h1'), { reused: true })
  assert.deepEqual(replayOf(rows, '9800000010', 'h2'), { reused: true })
  // A key whose rows carry no seller cart at all is not a checkout this route placed.
  assert.deepEqual(replayOf([row({})], '9800000010', 'h1'), { reused: true })
})

test('phone digits are the last ten digits, so +977 and dashes are one phone', () => {
  assert.equal(phoneDigits('+977 980-000-0010'), '9800000010')
  assert.equal(phoneDigits('9800000010'), '9800000010')
  assert.equal(phoneDigits(undefined), '')
})

test('the server house total differs from the page only by more than a rupee', () => {
  assert.equal(houseTotalChanged({ houseTotal: 1000.5 }, 1000), false)
  assert.equal(houseTotalChanged({ houseTotal: 1002 }, 1000), true)
  assert.equal(houseTotalChanged({}, 1000), true)
  assert.equal(houseTotalChanged(null, 1000), true)
})
