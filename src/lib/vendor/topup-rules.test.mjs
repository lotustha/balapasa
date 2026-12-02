import test from 'node:test'
import assert from 'node:assert/strict'
import {
  referenceKey, parseTopUp, parseWithdrawal, withdrawalRefusal, proofRefusal, readyToSell, MAX_PROOF_BYTES, MAX_TOPUP_PAISA, formatPaisa,
} from './topup-rules.ts'
import { SELLING_STALE_HOURS } from '../catalog/shop-state.ts'
import { MAX_BALANCE_PAISA, formatRs } from '../../../scripts/vendor/credit-rules.mjs'

const good = { method: 'BANK', amount: 1000, reference: 'TXN-0001' }

test('Rs 999 is under the minimum of 1000', () => {
  const r = parseTopUp({ ...good, amount: 999 }, 1000)
  assert.ok('error' in r)
  assert.match(r.error, /Rs 1,000/)
  const ok = parseTopUp({ ...good, amount: '1000' }, 1000)
  assert.deepEqual(ok, { method: 'BANK', amountPaisa: 100000, reference: 'TXN-0001', referenceKey: 'TXN0001' })
  assert.equal(parseTopUp({ ...good, amount: '1250.5' }, 1000).amountPaisa, 125050)
  assert.equal(parseTopUp({ ...good, amount: 1250.75 }, 1000).amountPaisa, 125075)
})

test('an amount with three decimals is refused', () => {
  for (const amount of [1000.123, '1000.123', 'abc', '', null, -1000, '1e4', Infinity, NaN]) {
    assert.ok('error' in parseTopUp({ ...good, amount }, 1000), String(amount))
  }
  // Above what a balance may ever hold.
  assert.ok('error' in parseTopUp({ ...good, amount: MAX_TOPUP_PAISA / 100 + 1 }, 1000))
})

test('a reference is trimmed and must have 4 to 64 characters', () => {
  assert.equal(parseTopUp({ ...good, reference: '  ab12  ' }, 1000).reference, 'ab12')
  assert.ok('error' in parseTopUp({ ...good, reference: 'ab1' }, 1000))
  assert.ok('error' in parseTopUp({ ...good, reference: 'x'.repeat(65) }, 1000))
  assert.equal(parseTopUp({ ...good, reference: 'x'.repeat(64) }, 1000).reference.length, 64)
  assert.ok('error' in parseTopUp({ ...good, reference: 12345 }, 1000))
  // Only punctuation has no key to compare.
  assert.ok('error' in parseTopUp({ ...good, reference: '----' }, 1000))
})

test('a method that is not BANK or WALLET_QR is refused', () => {
  for (const method of ['bank', 'CARD', '', undefined, 'ESEWA']) assert.ok('error' in parseTopUp({ ...good, method }, 1000), String(method))
  assert.equal(parseTopUp({ ...good, method: 'WALLET_QR' }, 1000).method, 'WALLET_QR')
  for (const raw of [null, 'x', [], 5]) assert.ok('error' in parseTopUp(raw, 1000))
})

test('a 6 MB file, a GIF and no file are each refused', () => {
  assert.ok(proofRefusal({ size: 6 * 1024 * 1024, type: 'image/png' }))
  assert.ok(proofRefusal({ size: 1000, type: 'image/gif' }))
  assert.ok(proofRefusal(null))
  assert.ok(proofRefusal({ size: 0, type: 'image/png' }))
  for (const type of ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']) assert.equal(proofRefusal({ size: 1000, type }), null, type)
  assert.equal(proofRefusal({ size: MAX_PROOF_BYTES, type: 'image/png' }), null)
  assert.ok(proofRefusal({ size: MAX_PROOF_BYTES + 1, type: 'image/png' }))
})

const NOW = new Date('2026-12-02T06:00:00Z')
const hoursAgo = h => new Date(NOW.getTime() - h * 3_600_000)
const READY_SHOP = {
  isPlatform: false, status: 'ACTIVE', catalogSyncedAt: hoursAgo(2), pickupAddress: 'Ward 4, Baneshwor', pickupDistrict: 'Kathmandu',
  phone: '9800000001', deliversTo: 'NEPAL', deliveryLocal: 100, deliveryElsewhere: 200,
}
const CREDIT = { availablePaisa: 600_00, floorPaisa: 500_00 }

test('a shop with no district, no charges or credit at the floor is not ready, and each missing thing is named', () => {
  assert.deepEqual(readyToSell(READY_SHOP, CREDIT, NOW), { ready: true, missing: [] })
  const r = readyToSell({ ...READY_SHOP, pickupDistrict: null, deliveryLocal: null, deliveryElsewhere: null }, { availablePaisa: 500_00, floorPaisa: 500_00 }, NOW)
  assert.equal(r.ready, false)
  assert.equal(r.missing.length, 4)
  assert.ok(r.missing.some(m => /district/i.test(m)), 'district')
  assert.ok(r.missing.some(m => /local delivery charge/i.test(m)), 'local')
  assert.ok(r.missing.some(m => /rest of Nepal/i.test(m)), 'elsewhere')
  assert.ok(r.missing.some(m => /credit/i.test(m)), 'credit')
  // No account at all is no credit.
  assert.ok(readyToSell(READY_SHOP, null, NOW).missing.some(m => /credit/i.test(m)))
  // Address, phone, a paused shop and delivery area.
  const more = readyToSell({ ...READY_SHOP, pickupAddress: '  ', phone: null, status: 'PAUSED', deliversTo: 'MARS' }, CREDIT, NOW)
  assert.equal(more.missing.length, 4)
  assert.ok(more.missing.some(m => /pickup address/i.test(m)))
  assert.ok(more.missing.some(m => /phone/i.test(m)))
  assert.ok(more.missing.some(m => /active/i.test(m)))
  assert.ok(more.missing.some(m => /where the shop delivers/i.test(m)))
})

test('a shop copied 37 hours ago is not ready and one copied 35 hours ago is', () => {
  const stale = readyToSell({ ...READY_SHOP, catalogSyncedAt: hoursAgo(37) }, CREDIT, NOW)
  assert.equal(stale.ready, false)
  assert.ok(stale.missing.some(m => /catalog/i.test(m)))
  assert.equal(readyToSell({ ...READY_SHOP, catalogSyncedAt: hoursAgo(35) }, CREDIT, NOW).ready, true)
  assert.equal(readyToSell({ ...READY_SHOP, catalogSyncedAt: null }, CREDIT, NOW).ready, false)
  assert.equal(SELLING_STALE_HOURS, 36) // the copy inside topup-rules.ts agrees
})

test('a local-only shop is ready without an elsewhere charge', () => {
  assert.equal(readyToSell({ ...READY_SHOP, deliversTo: 'LOCAL', deliveryElsewhere: null }, CREDIT, NOW).ready, true)
  assert.equal(readyToSell({ ...READY_SHOP, deliversTo: 'NEPAL', deliveryElsewhere: null }, CREDIT, NOW).ready, false)
  // A charge of 0 is a charge.
  assert.equal(readyToSell({ ...READY_SHOP, deliveryLocal: 0, deliveryElsewhere: 0 }, CREDIT, NOW).ready, true)
})

test('a platform shop is never ready to sell', () => {
  const r = readyToSell({ ...READY_SHOP, isPlatform: true }, { availablePaisa: 1e9, floorPaisa: 0 }, NOW)
  assert.equal(r.ready, false)
  assert.equal(r.missing.length, 1)
  assert.match(r.missing[0], /store itself/)
})

test('TXN123, txn-123 and TXN 123 are one reference key', () => {
  assert.equal(referenceKey('TXN123'), 'TXN123')
  assert.equal(referenceKey('txn-123'), 'TXN123')
  assert.equal(referenceKey('TXN 123'), 'TXN123')
  assert.equal(referenceKey(' t.x/n_1 2 3 '), 'TXN123')
  assert.equal(parseTopUp({ ...good, reference: 'txn 0001' }, 1000).referenceKey, parseTopUp(good, 1000).referenceKey)
})

test('a withdrawal above the available credit, of zero, or with three decimals is refused', () => {
  const payTo = 'NIC Asia, account 0123456789, Ram Shrestha'
  assert.deepEqual(parseWithdrawal({ amount: 500, payTo }, 600_00), { amountPaisa: 500_00, payTo })
  assert.deepEqual(parseWithdrawal({ amount: '600', payTo: `  ${payTo}  ` }, 600_00), { amountPaisa: 600_00, payTo })
  for (const amount of [600.01, 0, '0', -5, 1.234, 'x', null]) assert.ok('error' in parseWithdrawal({ amount, payTo }, 600_00), String(amount))
  assert.ok('error' in parseWithdrawal({ amount: 10, payTo: 'short' }, 600_00))
  assert.ok('error' in parseWithdrawal({ amount: 10, payTo: 'x'.repeat(501) }, 600_00))
  assert.ok('error' in parseWithdrawal({ amount: 10, payTo }, 0))
  assert.ok('error' in parseWithdrawal({ amount: 10, payTo }, -500))
  assert.ok('error' in parseWithdrawal(null, 600_00))
})

test('a withdrawal is refused while an order is open or an advertisement runs', () => {
  const sentence = 'You can ask for credit back once you have no open order and no running advertisement.'
  assert.equal(withdrawalRefusal({ openOrders: 1, runningBookings: 0 }), sentence)
  assert.equal(withdrawalRefusal({ openOrders: 0, runningBookings: 2 }), sentence)
  assert.equal(withdrawalRefusal({ openOrders: 0, runningBookings: 0 }), null)
})

test("the top-up cap is the ledger's balance cap", () => {
  assert.equal(MAX_TOPUP_PAISA, MAX_BALANCE_PAISA)
})

// -- The selling setup and credit page say what to do (vendor selling, Task 13) --

test('each missing thing of the selling setup is said as what to do', () => {
  const r = readyToSell({ ...READY_SHOP, pickupDistrict: null }, CREDIT, NOW)
  assert.deepEqual(r.missing, ['Add your pickup district.'])
  const all = readyToSell({ ...READY_SHOP, pickupAddress: null, pickupDistrict: null, phone: null, deliversTo: null, deliveryLocal: null, status: 'PAUSED', catalogSyncedAt: null }, null, NOW)
  for (const m of all.missing) assert.match(m, /^(Add|Choose|Resume|Wait|Top up)\b/, m)
})

test('paisa read as rupees, with the sign and two decimals only when there are paisa', () => {
  assert.equal(formatPaisa(0), 'Rs 0')
  assert.equal(formatPaisa(50000), 'Rs 500')
  assert.equal(formatPaisa(-2250), '-Rs 22.50')
  assert.equal(formatPaisa(12345678), 'Rs 1,23,456.78')
  for (const p of [0, 1, -1, 99, 100, 2250, -2250, 150000, 123456789]) assert.equal(formatPaisa(p), formatRs(p), String(p))
})
