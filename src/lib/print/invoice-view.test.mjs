import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoiceView, invoiceFileName } from './invoice-view.ts'

const store = { name: 'Bala Pasa', url: 'https://x', phone: '1', email: '', address: 'Kathmandu', pan: '' }
const order = (over = {}) => ({
  id: 'cmabcdefgh', orderCode: 'DZ-1', createdAt: new Date('2026-12-23T20:00:00Z'), name: 'Sarita', phone: '9800000000', email: null,
  address: 'Sitapaila', house: null, road: null, city: 'Kathmandu', subtotal: 1350, deliveryCharge: 100, total: 1450,
  paymentMethod: 'COD', paymentStatus: 'UNPAID', codAmount: null, advancePaid: null, advanceMethod: null, hasVat: false, vatAmount: 0,
  items: [{ name: 'Belt', quantity: 2, price: 675 }], ...over,
})

test('invoiceView: the figures balance and the date is the Nepal day', () => {
  const v = invoiceView(order(), store)
  assert.equal(v.date, '24 December 2026')
  assert.deepEqual(v.totals, [['Subtotal', 'NPR 1,350'], ['Delivery charge', 'NPR 100'], ['TOTAL', 'NPR 1,450']])
  assert.deepEqual(v.lines, [{ name: 'Belt', quantity: 2, price: 'NPR 675', amount: 'NPR 1,350' }])
  assert.deepEqual(v.billTo, ['Sarita', 'Sitapaila', 'Kathmandu', '9800000000'])
  const d = invoiceView(order({ total: 1250, hasVat: true, vatAmount: 155 }), store)
  assert.deepEqual(d.totals.map((t) => t[0]), ['Subtotal', 'Discount', 'VAT (13%) included', 'Delivery charge', 'TOTAL'])
  assert.equal(d.totals[1][1], '- NPR 200')
})

test('invoiceView: what is due on delivery', () => {
  assert.equal(invoiceView(order(), store).collect, 'NPR 1,450')
  assert.equal(invoiceView(order({ paymentStatus: 'PAID' }), store).collect, null)
  assert.equal(invoiceView(order({ paymentMethod: 'ESEWA', paymentStatus: 'PAID' }), store).collect, null)
  const p = invoiceView(order({ paymentMethod: 'PARTIAL_COD', codAmount: 1000, advancePaid: 450 }), store)
  assert.equal(p.collect, 'NPR 1,000')
  assert.equal(p.advance, 'Advance paid: NPR 450')
})

test('invoiceView: no order code falls back to the id; file names are safe', () => {
  assert.equal(invoiceView(order({ orderCode: null }), store).number, 'CMABCDEF')
  assert.equal(invoiceFileName('DZ-15/../1'), 'Invoice-DZ-15-1.pdf')
})
