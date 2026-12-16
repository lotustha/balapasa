import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shapeAnalytics, buildSupplierBoard, maskApiKey, enrichEvent } from './admin-summaries.ts'

const base = {
  totalOrders: 4, monthOrders: 2, weekOrders: 1, totalRevenue: 1000, monthRevenue: 400,
  customerCount: 9, productCount: 30, ordersByStatus: [{ status: 'PENDING', _count: 3 }],
  topProducts: [{ id: 'p', name: 'P', images: ['a'], qty: 5n, rev: 250 }],
  topCategories: [{ name: 'C', qty: 2n, rev: 90 }],
  dailyRevenue: [{ day: 'Dec 01', rev: 7n }],
}

test('analytics: average, bigint to number, null sums to 0', () => {
  const s = shapeAnalytics(base)
  assert.equal(s.avgOrder, 250)
  assert.equal(s.topProducts[0].qty, 5)
  assert.equal(typeof s.dailyRevenue[0].rev, 'number')
  const empty = shapeAnalytics({ ...base, totalOrders: 0, totalRevenue: null, monthRevenue: null })
  assert.equal(empty.avgOrder, 0)
  assert.equal(empty.totalRevenue, 0)
  assert.equal(empty.monthRevenue, 0)
  assert.doesNotThrow(() => JSON.stringify(s))
})

test('suppliers: productCount and low stock grouped per supplier', () => {
  const sup = (id, n) => ({ id, name: id, contactName: null, email: null, phone: null, address: null, notes: null, isActive: true, _count: { products: n } })
  const low = [
    { id: 'a', name: 'A', sku: null, stock: 0, lowStockThreshold: 5, supplierId: 's1' },
    { id: 'b', name: 'B', sku: 'B1', stock: 2, lowStockThreshold: 5, supplierId: 's1' },
  ]
  const out = buildSupplierBoard([sup('s1', 7), sup('s2', 0)], low)
  assert.equal(out[0].productCount, 7)
  assert.deepEqual(out[0].lowStock.map(p => p.id), ['a', 'b'])
  assert.equal('supplierId' in out[0].lowStock[0], false)
  assert.deepEqual(out[1].lowStock, [])
})

test('api key is masked to last four and never returned whole', () => {
  assert.equal(maskApiKey('re_abcdef1234'), '••••1234')
  assert.equal(maskApiKey(null), '')
  assert.equal(maskApiKey(''), '')
  assert.equal(maskApiKey('re_abcdef1234').includes('abcdef'), false)
})

test('email event: active variant name and accent, fallbacks', () => {
  const e = { id: 'x', label: 'X', description: 'd', variantCount: 2, customerFacing: true }
  const vs = [{ id: 'v1', name: 'One', accent: '#111' }, { id: 'v2', name: 'Two', accent: '#222' }]
  assert.deepEqual(enrichEvent(e, 'v2', vs), { ...e, activeId: 'v2', activeName: 'Two', activeAccent: '#222' })
  const f = enrichEvent(e, 'gone', vs)
  assert.equal(f.activeName, 'gone')
  assert.equal(f.activeAccent, '#16A34A')
})
