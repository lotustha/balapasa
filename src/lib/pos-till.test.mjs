import { test } from 'node:test'
import assert from 'node:assert/strict'
import { priceTill, clampDiscount, toPaisa, paisaToRupees, PRICES_CHANGED, TILL_BAD_LINE, TILL_UNKNOWN_PRODUCT } from './pos-till.ts'
import { effectiveUnitPrice } from './sale-status.ts'

const p = (over = {}) => ({ id: 'a', name: 'Kettle', unitPaisa: 199999, isActive: true, trackInventory: true, stock: 10, ...over })

test('the server prices every line and the totals', () => {
  const r = priceTill({
    items: [{ id: 'a', quantity: 2, price: 1999.99 }, { id: 'b', quantity: 3, price: 19.99 }],
    products: [p(), p({ id: 'b', name: 'Cup', unitPaisa: 1999 })],
    subtotal: 4059.95, total: 4059.95,
  })
  assert.equal(r.ok, true)
  assert.equal(r.subtotalPaisa, 405995)
  assert.equal(r.totalPaisa, 405995)
  assert.deepEqual(r.lines.map(l => l.linePaisa), [399998, 5997])
})

test("the app's paisa-exact figures and the website's float sums are both accepted", () => {
  // 0.1 + 0.2 + 3 × 19.99 in floats is 60.27000000000001; the app sends 60.27.
  const products = [p({ id: 'x', unitPaisa: 10 }), p({ id: 'y', unitPaisa: 20 }), p({ id: 'z', unitPaisa: 1999 })]
  const items = [{ id: 'x', quantity: 1, price: 0.1 }, { id: 'y', quantity: 1, price: 0.2 }, { id: 'z', quantity: 3, price: 19.99 }]
  const floatSum = 0.1 + 0.2 + 19.99 * 3
  assert.notEqual(floatSum, 60.27)
  for (const total of [60.27, floatSum]) {
    const r = priceTill({ items, products, subtotal: total, total })
    assert.equal(r.ok, true)
    assert.equal(r.totalPaisa, 6027)
  }
})

test('a line price that differs from the server is refused with 409', () => {
  const r = priceTill({ items: [{ id: 'a', quantity: 1, price: 1500 }], products: [p()], total: 1500 })
  assert.deepEqual(r, { ok: false, status: 409, error: PRICES_CHANGED, lines: [{ productId: 'a', unitPrice: 1999.99 }] })
})

test('a total that differs from the server is refused even when line prices are not sent', () => {
  const r = priceTill({ items: [{ id: 'a', quantity: 1 }], products: [p()], total: 1999 })
  assert.deepEqual(r, { ok: false, status: 409, error: PRICES_CHANGED, lines: [{ productId: 'a', unitPrice: 1999.99 }] })
  const s = priceTill({
    items: [{ id: 'a', quantity: 1 }, { id: 'b', quantity: 1 }, { id: 'a', quantity: 1 }],
    products: [p(), p({ id: 'b', unitPaisa: 50 })], subtotal: 1999,
  })
  assert.deepEqual(s, { ok: false, status: 409, error: PRICES_CHANGED, lines: [{ productId: 'a', unitPrice: 1999.99 }, { productId: 'b', unitPrice: 0.5 }] })
})

test('without a total, the server figures are used', () => {
  const r = priceTill({ items: [{ id: 'a', quantity: 1 }], products: [p()] })
  assert.equal(r.ok, true)
  assert.equal(r.totalPaisa, 199999)
})

test('the discount is clamped to 0 ≤ discount ≤ subtotal', () => {
  assert.equal(clampDiscount(50, 10000), 5000)
  assert.equal(clampDiscount(500, 10000), 10000)
  assert.equal(clampDiscount(-5, 10000), 0)
  assert.equal(clampDiscount('10', 10000), 0)
  assert.equal(clampDiscount(undefined, 10000), 0)
  const r = priceTill({ items: [{ id: 'a', quantity: 1, price: 1999.99 }], products: [p()], discount: 99999, total: 0 })
  assert.equal(r.ok, true)
  assert.equal(r.discountPaisa, 199999)
  assert.equal(r.totalPaisa, 0)
  const d = priceTill({ items: [{ id: 'a', quantity: 1, price: 1999.99 }], products: [p()], discount: 0.99, total: 1999 })
  assert.equal(d.ok, true)
  assert.equal(d.totalPaisa, 199900)
})

test('drafts, priceless products and short stock are refused', () => {
  assert.deepEqual(priceTill({ items: [{ id: 'a', quantity: 1 }], products: [p({ isActive: false })] }),
    { ok: false, status: 409, error: 'Kettle is a draft and not on sale.' })
  assert.deepEqual(priceTill({ items: [{ id: 'a', quantity: 1 }], products: [p({ unitPaisa: 0 })] }),
    { ok: false, status: 409, error: 'Kettle has no price.' })
  assert.deepEqual(priceTill({ items: [{ id: 'a', quantity: 11 }], products: [p()] }),
    { ok: false, status: 409, error: 'Only 10 of Kettle left.' })
  assert.deepEqual(priceTill({ items: [{ id: 'a', quantity: 1 }], products: [p({ stock: 0 })] }),
    { ok: false, status: 409, error: 'Kettle is out of stock.' })
  // Two lines of one product count together.
  assert.equal(priceTill({ items: [{ id: 'a', quantity: 6 }, { id: 'a', quantity: 5 }], products: [p()] }).ok, false)
  // Untracked stock is not limited.
  assert.equal(priceTill({ items: [{ id: 'a', quantity: 50 }], products: [p({ trackInventory: false, stock: 0 })] }).ok, true)
})

test('bad lines and unknown products are 400', () => {
  assert.equal(priceTill({ items: [], products: [] }).status, 400)
  assert.deepEqual(priceTill({ items: [{ id: 'a', quantity: 1.5 }], products: [p()] }), { ok: false, status: 400, error: TILL_BAD_LINE })
  assert.deepEqual(priceTill({ items: [{ id: 'a', quantity: 0 }], products: [p()] }), { ok: false, status: 400, error: TILL_BAD_LINE })
  assert.deepEqual(priceTill({ items: [{ quantity: 1 }], products: [p()] }), { ok: false, status: 400, error: TILL_BAD_LINE })
  assert.deepEqual(priceTill({ items: [{ id: 'zz', quantity: 1 }], products: [p()] }), { ok: false, status: 400, error: TILL_UNKNOWN_PRODUCT })
})

test('paisa helpers', () => {
  assert.equal(toPaisa(1999.99), 199999)
  assert.equal(toPaisa(1499.5), 149950)
  assert.equal(toPaisa('1'), null)
  assert.equal(paisaToRupees(6027), 60.27)
})

test('the effective price is the sale price only while the sale is live and below the price', () => {
  const now = new Date('2026-12-16T10:00:00Z')
  const base = { price: 1000, salePrice: 800, salePriceStartsAt: null, salePriceExpiresAt: null }
  assert.equal(effectiveUnitPrice(base, now), 800)
  assert.equal(effectiveUnitPrice({ ...base, salePriceExpiresAt: '2026-12-15T00:00:00Z' }, now), 1000)
  assert.equal(effectiveUnitPrice({ ...base, salePriceStartsAt: new Date('2026-12-17T00:00:00Z') }, now), 1000)
  assert.equal(effectiveUnitPrice({ ...base, salePrice: 1200 }, now), 1000)
  assert.equal(effectiveUnitPrice({ ...base, salePrice: null }, now), 1000)
  assert.equal(effectiveUnitPrice({ ...base, salePriceExpiresAt: '2026-12-17T00:00:00Z' }, now), 800)
})
