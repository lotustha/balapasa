import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_BALANCE_PAISA, KINDS, toPaisa, formatRs, effect, refusal, apply, settleRefusal,
  reconcile, reconcileOrders, level, crossing,
} from './credit-rules.mjs'
import { GUARD_SQL } from './credit-sql.mjs'

const acct = (balancePaisa, heldPaisa = 0) => ({ balancePaisa, heldPaisa })

// Builds a ledger the way moveCredit would: each entry's after-figures follow from the one before.
function ledger(moves, vendorId = 'v1') {
  let balance = 0, held = 0, seq = 0
  return moves.map(([kind, amount, refId = `r${seq + 1}`, extra = {}]) => {
    const e = effect(kind, amount)
    balance += e.balance; held += e.held; seq += 1
    return {
      vendorId, kind, amountPaisa: e.balance, heldDeltaPaisa: e.held,
      balanceAfterPaisa: balance, heldAfterPaisa: held,
      refType: kind.startsWith('COMMISSION') || kind === 'HOLD_RELEASE' ? 'ORDER' : 'TOPUP', refId,
      seq: String(seq), createdAt: '2026-12-01T10:00:00.000Z', ...extra,
    }
  })
}
const accountOf = entries => {
  const last = entries[entries.length - 1]
  return acct(last?.balanceAfterPaisa ?? 0, last?.heldAfterPaisa ?? 0)
}

test('Rs 114.95 is 11495 paisa and 0.1 + 0.2 rupees is 30 paisa', () => {
  assert.equal(toPaisa(114.95), 11495)
  assert.equal(toPaisa(0.1 + 0.2), 30)
  assert.equal(toPaisa(1000), 100000)
})

test('a non-finite amount throws', () => {
  for (const bad of [NaN, Infinity, -Infinity, '12', null, undefined]) assert.throws(() => toPaisa(bad))
})

test('whole rupees print without decimals, others with two', () => {
  assert.equal(formatRs(123450), 'Rs 1,234.50')
  assert.equal(formatRs(100000), 'Rs 1,000')
  assert.equal(formatRs(5), 'Rs 0.05')
  assert.equal(formatRs(-150), '-Rs 1.50')
  assert.equal(formatRs(10000000), 'Rs 1,00,000')
})

test('a top-up raises the balance and leaves held alone', () => {
  for (const kind of ['TOPUP', 'REFUND', 'SPONSORED_REFUND']) assert.deepEqual(effect(kind, 500), { balance: 500, held: 0 })
})

test('a hold raises held and leaves the balance alone', () => {
  assert.deepEqual(effect('COMMISSION_HOLD', 500), { balance: 0, held: 500 })
})

test('a charge lowers both by the same amount', () => {
  assert.deepEqual(effect('COMMISSION_CHARGE', 500), { balance: -500, held: -500 })
})

test('a release lowers held only', () => {
  assert.deepEqual(effect('HOLD_RELEASE', 500), { balance: 0, held: -500 })
})

test('debits lower the balance only, and an adjustment takes either sign', () => {
  for (const kind of ['SPONSORED_CHARGE', 'WITHDRAWAL', 'LATE_CHARGE']) assert.deepEqual(effect(kind, 500), { balance: -500, held: 0 })
  assert.deepEqual(effect('ADJUSTMENT', 500), { balance: 500, held: 0 })
  assert.deepEqual(effect('ADJUSTMENT', -500), { balance: -500, held: 0 })
  assert.throws(() => effect('TOPUP', -500))
  assert.throws(() => effect('GIFT', 500))
  assert.throws(() => effect('TOPUP', 1.5))
})

test('a hold that would leave less than the floor is insufficient', () => {
  assert.equal(refusal('COMMISSION_HOLD', acct(100000, 0), 50001, 50000), 'insufficient')
  assert.equal(refusal('COMMISSION_HOLD', acct(100000, 45000), 5001, 50000), 'insufficient')
  assert.deepEqual(apply(acct(100000, 0), 'COMMISSION_HOLD', 50001, 50000), { ok: false, reason: 'insufficient' })
})

test('a hold that leaves exactly the floor is accepted', () => {
  assert.equal(refusal('COMMISSION_HOLD', acct(100000, 45000), 5000, 50000), null)
  assert.deepEqual(apply(acct(100000, 45000), 'COMMISSION_HOLD', 5000, 50000), { ok: true, balancePaisa: 100000, heldPaisa: 50000 })
})

test('a sponsored charge uses the level it is handed as its floor', () => {
  assert.equal(refusal('SPONSORED_CHARGE', acct(200000, 0), 50000, 150000), null)
  assert.equal(refusal('SPONSORED_CHARGE', acct(200000, 0), 50001, 150000), 'insufficient')
})

test('a charge larger than what is held is not-held', () => {
  assert.equal(refusal('COMMISSION_CHARGE', acct(100000, 400), 500, 0), 'not-held')
  assert.equal(refusal('HOLD_RELEASE', acct(100000, 400), 500, 0), 'not-held')
  assert.equal(refusal('COMMISSION_CHARGE', acct(100000, 500), 500, 99999), null)
})

test('a negative adjustment cannot take the balance under what is held', () => {
  assert.equal(refusal('ADJUSTMENT', acct(10000, 4000), -6001, 0), 'insufficient')
  assert.equal(refusal('ADJUSTMENT', acct(10000, 4000), -6000, 0), null)
  assert.equal(refusal('LATE_CHARGE', acct(10000, 4000), 6001, 0), 'insufficient')
})

test('a top-up past one crore is over-cap', () => {
  assert.equal(MAX_BALANCE_PAISA, 1_000_000_000)
  assert.equal(refusal('TOPUP', acct(MAX_BALANCE_PAISA - 100), 100, 0), null)
  assert.equal(refusal('TOPUP', acct(MAX_BALANCE_PAISA - 100), 101, 0), 'over-cap')
  assert.equal(refusal('ADJUSTMENT', acct(MAX_BALANCE_PAISA), 1, 0), 'over-cap')
  assert.equal(refusal('REFUND', acct(MAX_BALANCE_PAISA), 1, 0), 'over-cap')
})

test('a zero amount throws for every kind', () => {
  for (const kind of KINDS) {
    assert.throws(() => effect(kind, 0), undefined, kind)
    assert.throws(() => apply(acct(100000), kind, 0, 0), undefined, kind)
  }
})

test('a withdrawal cannot take the balance under what is held and ignores the floor', () => {
  assert.equal(refusal('WITHDRAWAL', acct(100000, 20000), 80000, 50000), null)
  assert.equal(refusal('WITHDRAWAL', acct(100000, 20000), 80001, 50000), 'insufficient')
})

test('a charge for an order with no hold is not-held, whatever else is held', () => {
  assert.equal(settleRefusal([], 'COMMISSION_CHARGE'), 'not-held')
  assert.equal(settleRefusal([], 'HOLD_RELEASE'), 'not-held')
  assert.equal(settleRefusal(['COMMISSION_HOLD'], 'COMMISSION_CHARGE'), null)
  assert.equal(settleRefusal(['COMMISSION_HOLD'], 'HOLD_RELEASE'), null)
})

test('a release after a charge of the same order is duplicate, and a charge after a release', () => {
  assert.equal(settleRefusal(['COMMISSION_HOLD', 'COMMISSION_CHARGE'], 'HOLD_RELEASE'), 'duplicate')
  assert.equal(settleRefusal(['COMMISSION_HOLD', 'HOLD_RELEASE'], 'COMMISSION_CHARGE'), 'duplicate')
  assert.equal(settleRefusal(['COMMISSION_HOLD', 'COMMISSION_CHARGE'], 'COMMISSION_CHARGE'), 'duplicate')
})

test('a ledger of top-up, hold, charge reconciles', () => {
  const entries = ledger([['TOPUP', 100000, 't1'], ['COMMISSION_HOLD', 5000, 'o1'], ['COMMISSION_CHARGE', 5000, 'o1']])
  assert.deepEqual(reconcile(accountOf(entries), entries), { ok: true, problems: [] })
  assert.deepEqual(reconcile(acct(0, 0), []), { ok: true, problems: [] })
})

test('a balance one paisa off its ledger is reported', () => {
  const entries = ledger([['TOPUP', 100000], ['COMMISSION_HOLD', 5000, 'o1']])
  const r = reconcile(acct(100001, 5000), entries)
  assert.equal(r.ok, false)
  assert.ok(r.problems.some(p => /balance/.test(p)), r.problems.join('; '))
})

test('an entry whose after-figure does not follow from the one before is reported', () => {
  const entries = ledger([['TOPUP', 100000], ['COMMISSION_HOLD', 5000, 'o1'], ['COMMISSION_HOLD', 3000, 'o2']])
  entries[1] = { ...entries[1], heldAfterPaisa: 4000 }
  const r = reconcile(accountOf(entries), entries)
  assert.equal(r.ok, false)
  assert.ok(r.problems.some(p => /seq 2/.test(p)), r.problems.join('; '))
})

test('a negative figure or held above the balance is reported', () => {
  const entries = ledger([['TOPUP', 1000], ['COMMISSION_HOLD', 2000, 'o1']])
  const r = reconcile(accountOf(entries), entries)
  assert.equal(r.ok, false)
  assert.ok(r.problems.some(p => /held .* above the balance/.test(p)), r.problems.join('; '))
})

test('two entries with the same createdAt reconcile by seq', () => {
  const entries = ledger([['TOPUP', 100000], ['COMMISSION_HOLD', 5000, 'o1'], ['COMMISSION_HOLD', 3000, 'o2']])
  assert.equal(new Set(entries.map(e => e.createdAt)).size, 1)
  assert.equal(reconcile(accountOf(entries), entries).ok, true)
})

test('entries handed over out of seq order are sorted before the walk', () => {
  const entries = ledger([['TOPUP', 100000], ['COMMISSION_HOLD', 5000, 'o1'], ['COMMISSION_CHARGE', 5000, 'o1'],
    ['TOPUP', 1000], ['COMMISSION_HOLD', 700, 'o2'], ['COMMISSION_HOLD', 300, 'o3'], ['TOPUP', 1, 't9'], ['TOPUP', 2, 't10']])
  // seq as strings from pg: '10' must sort after '9', not after '1'.
  const shuffled = [entries[7], entries[2], entries[0], entries[5], entries[6], entries[1], entries[4], entries[3]]
  assert.equal(reconcile(accountOf(entries), shuffled).ok, true)
})

const order = (orderId, settlement, commissionPaisa, stage = 'NEW', orderCode = `SEED-${orderId}`) =>
  ({ orderId, orderCode, settlement, commissionPaisa, stage })

test('a held and a charged order reconcile with the orders', () => {
  const entries = ledger([['TOPUP', 100000], ['COMMISSION_HOLD', 5000, 'o1'], ['COMMISSION_HOLD', 3000, 'o2'],
    ['COMMISSION_CHARGE', 5000, 'o1'], ['COMMISSION_HOLD', 2000, 'o3'], ['HOLD_RELEASE', 2000, 'o3']])
  const orders = [order('o1', 'CHARGED', 5000, 'DELIVERED'), order('o2', 'HELD', 3000, 'ACCEPTED'), order('o3', 'RELEASED', 2000, 'CANCELLED')]
  assert.deepEqual(reconcileOrders(accountOf(entries), entries, orders), { ok: true, problems: [] })
})

test('a cancelled order still held is reported with its code', () => {
  const entries = ledger([['TOPUP', 100000], ['COMMISSION_HOLD', 5000, 'o1']])
  const r = reconcileOrders(accountOf(entries), entries, [order('o1', 'HELD', 5000, 'CANCELLED', 'BLP-SEED-0001')])
  assert.equal(r.ok, false)
  assert.ok(r.problems.some(p => p.includes('BLP-SEED-0001') && /CANCELLED/.test(p)), r.problems.join('; '))
})

test('a delivered order with no charge is reported', () => {
  const entries = ledger([['TOPUP', 100000], ['COMMISSION_HOLD', 5000, 'o1'], ['HOLD_RELEASE', 5000, 'o1']])
  // Marked CHARGED but the ledger holds a release instead.
  const r = reconcileOrders(accountOf(entries), entries, [order('o1', 'CHARGED', 5000, 'DELIVERED', 'BLP-SEED-0002')])
  assert.equal(r.ok, false)
  assert.ok(r.problems.some(p => p.includes('BLP-SEED-0002') && /charge/.test(p)), r.problems.join('; '))
})

test('a charge that differs from its hold is reported', () => {
  const entries = ledger([['TOPUP', 100000], ['COMMISSION_HOLD', 5000, 'o1'], ['COMMISSION_CHARGE', 4000, 'o1']])
  const r = reconcileOrders(accountOf(entries), entries, [order('o1', 'CHARGED', 5000, 'DELIVERED', 'BLP-SEED-0003')])
  assert.equal(r.ok, false)
  assert.ok(r.problems.some(p => p.includes('BLP-SEED-0003')), r.problems.join('; '))
})

test('a hold that points at no order is reported', () => {
  const entries = ledger([['TOPUP', 100000], ['COMMISSION_HOLD', 5000, 'ghost']])
  const r = reconcileOrders(accountOf(entries), entries, [])
  assert.equal(r.ok, false)
  assert.ok(r.problems.some(p => p.includes('ghost')), r.problems.join('; '))
})

test('held that does not equal the open commissions is reported', () => {
  const entries = ledger([['TOPUP', 100000], ['COMMISSION_HOLD', 5000, 'o1']])
  const r = reconcileOrders(accountOf(entries), entries, [order('o1', 'REVIEW', 5000, 'HANDED_OVER'), order('o2', 'HELD', 100, 'NEW', 'BLP-SEED-0009')])
  assert.equal(r.ok, false)
  assert.ok(r.problems.some(p => /held/.test(p)), r.problems.join('; '))
})

test('an order at a rate of 0 has settlement NONE and no entry, and that reconciles', () => {
  const entries = ledger([['TOPUP', 100000]])
  assert.deepEqual(reconcileOrders(accountOf(entries), entries, [order('o1', 'NONE', 0, 'DELIVERED')]), { ok: true, problems: [] })
  const withHold = ledger([['TOPUP', 100000], ['COMMISSION_HOLD', 5000, 'o1']])
  assert.equal(reconcileOrders(accountOf(withHold), withHold, [order('o1', 'NONE', 0, 'NEW', 'BLP-SEED-0004')]).ok, false)
})

test('available at the floor is stopped, under the warn level is low', () => {
  const levels = { floorPaisa: 50000, warnPaisa: 150000 }
  assert.equal(level(acct(100000, 50000), levels), 'stopped')
  assert.equal(level(acct(40000, 0), levels), 'stopped')
  assert.equal(level(acct(100001, 50000), levels), 'low')
  assert.equal(level(acct(149999, 0), levels), 'low')
  assert.equal(level(acct(150000, 0), levels), 'ok')
})

test('falling to the floor is closed, a top-up above it is reopened, staying above is null', () => {
  assert.equal(crossing(acct(100000, 45000), acct(100000, 50000), 50000), 'closed')
  assert.equal(crossing(acct(100000, 50000), acct(110000, 50000), 50000), 'reopened')
  assert.equal(crossing(acct(200000, 0), acct(200000, 5000), 50000), null)
  assert.equal(crossing(acct(10000, 0), acct(20000, 0), 50000), null)
})

test('the SQL guard for each kind names the same comparison as refusal', () => {
  const expected = {
    TOPUP: 'balance_paisa + {amount} <= 1000000000',
    REFUND: 'balance_paisa + {amount} <= 1000000000',
    SPONSORED_REFUND: 'balance_paisa + {amount} <= 1000000000',
    COMMISSION_HOLD: 'balance_paisa - held_paisa - {amount} >= {floor}',
    SPONSORED_CHARGE: 'balance_paisa - held_paisa - {amount} >= {floor}',
    COMMISSION_CHARGE: 'held_paisa >= {amount}',
    HOLD_RELEASE: 'held_paisa >= {amount}',
    WITHDRAWAL: 'balance_paisa - {amount} >= held_paisa',
    LATE_CHARGE: 'balance_paisa - {amount} >= held_paisa',
    ADJUSTMENT: 'balance_paisa + {amount} <= 1000000000 AND balance_paisa + {amount} >= held_paisa',
  }
  assert.deepEqual(Object.keys(GUARD_SQL).sort(), [...KINDS].sort())
  assert.deepEqual(GUARD_SQL, expected)
  // And the SQL agrees with refusal on the edges, evaluated over the same figures.
  const evalSql = (frag, a, amount, floor) => Function('balance_paisa', 'held_paisa', `return ${frag
    .replaceAll('{amount}', String(amount)).replaceAll('{floor}', String(floor)).replaceAll(' AND ', ' && ')}`)(a.balancePaisa, a.heldPaisa)
  const cases = [[acct(100000, 45000), 5000, 50000], [acct(100000, 45000), 5001, 50000], [acct(10000, 4000), 6000, 0],
    [acct(10000, 4000), 6001, 0], [acct(MAX_BALANCE_PAISA - 1), 1, 0], [acct(MAX_BALANCE_PAISA - 1), 2, 0], [acct(500, 500), 500, 0], [acct(500, 499), 500, 0]]
  for (const kind of KINDS) for (const [a, amount, floor] of cases) {
    const signed = kind === 'ADJUSTMENT' ? -amount : amount
    assert.equal(evalSql(GUARD_SQL[kind], a, signed, floor), refusal(kind, a, signed, floor) === null, `${kind} ${JSON.stringify([a, signed, floor])}`)
  }
})
