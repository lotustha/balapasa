import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  defaultEffectiveDay, commissionByDay, liabilities, nepalToday, effectiveAtFor, addDays, byShop,
} from './report-rules.ts'

// Nepal is UTC+5:45. 23:50 in Kathmandu on 5 December is 18:05 UTC the same day.
const at = iso => new Date(iso)
const entry = (kind, amountPaisa, createdAt, shopId = 's1') => ({ kind, amountPaisa, createdAt: at(createdAt), shopId })

test('a charge at 23:50 Nepal time belongs to that Nepal day', () => {
  const rows = commissionByDay([
    entry('COMMISSION_CHARGE', -5000, '2026-12-05T18:05:00Z'), // 23:50 on the 5th in Nepal
    entry('COMMISSION_CHARGE', -700, '2026-12-05T18:20:00Z'), // 00:05 on the 6th in Nepal
  ], ['2026-12-05', '2026-12-06'])
  assert.deepEqual(rows, [
    { day: '2026-12-05', chargedPaisa: 5000, sponsoredPaisa: 0 },
    { day: '2026-12-06', chargedPaisa: 700, sponsoredPaisa: 0 },
  ])
})

test('holds and releases are not income', () => {
  const rows = commissionByDay([
    entry('COMMISSION_HOLD', 0, '2026-12-05T06:00:00Z'),
    entry('HOLD_RELEASE', 0, '2026-12-05T07:00:00Z'),
    entry('COMMISSION_CHARGE', -1200, '2026-12-05T08:00:00Z'),
  ], ['2026-12-05'])
  assert.deepEqual(rows, [{ day: '2026-12-05', chargedPaisa: 1200, sponsoredPaisa: 0 }])
})

test('top-ups are a liability and never income', () => {
  const rows = commissionByDay([entry('TOPUP', 500000, '2026-12-05T06:00:00Z')], ['2026-12-05'])
  assert.deepEqual(rows, [{ day: '2026-12-05', chargedPaisa: 0, sponsoredPaisa: 0 }])
  assert.deepEqual(liabilities([{ balancePaisa: 500000, heldPaisa: 0 }, { balancePaisa: 120000, heldPaisa: 2000 }]), { balancePaisa: 620000, heldPaisa: 2000 })
})

test('a withdrawal lowers the liability and is never an expense or income', () => {
  const rows = commissionByDay([entry('WITHDRAWAL', -50000, '2026-12-05T06:00:00Z')], ['2026-12-05'])
  assert.deepEqual(rows, [{ day: '2026-12-05', chargedPaisa: 0, sponsoredPaisa: 0 }])
  // The account after the withdrawal is what the liability reads.
  assert.deepEqual(liabilities([{ balancePaisa: 450000, heldPaisa: 0 }]), { balancePaisa: 450000, heldPaisa: 0 })
  assert.deepEqual(liabilities([]), { balancePaisa: 0, heldPaisa: 0 })
})

test('sponsored refunds reduce sponsored income of their own day', () => {
  const rows = commissionByDay([
    entry('SPONSORED_CHARGE', -30000, '2026-12-05T06:00:00Z'),
    entry('SPONSORED_REFUND', 10000, '2026-12-06T06:00:00Z'),
  ], ['2026-12-05', '2026-12-06'])
  assert.deepEqual(rows, [
    { day: '2026-12-05', chargedPaisa: 0, sponsoredPaisa: 30000 },
    { day: '2026-12-06', chargedPaisa: 0, sponsoredPaisa: -10000 },
  ])
})

test('a commission given back and a late charge count on their own days', () => {
  const rows = commissionByDay([
    entry('REFUND', 400, '2026-12-05T06:00:00Z'),
    entry('LATE_CHARGE', -900, '2026-12-05T07:00:00Z'),
  ], ['2026-12-05'])
  assert.deepEqual(rows, [{ day: '2026-12-05', chargedPaisa: 500, sponsoredPaisa: 0 }])
})

test('income by shop adds the same kinds per shop', () => {
  const rows = byShop([
    entry('COMMISSION_CHARGE', -1000, '2026-12-05T06:00:00Z', 'a'),
    entry('COMMISSION_CHARGE', -500, '2026-12-05T06:00:00Z', 'b'),
    entry('SPONSORED_CHARGE', -300, '2026-12-05T06:00:00Z', 'a'),
    entry('TOPUP', 9000, '2026-12-05T06:00:00Z', 'a'),
  ])
  assert.deepEqual(rows, [
    { shopId: 'a', chargedPaisa: 1000, sponsoredPaisa: 300 },
    { shopId: 'b', chargedPaisa: 500, sponsoredPaisa: 0 },
  ])
})

test('an increase of a rate or of the floor is proposed seven days ahead, a decrease today', () => {
  const today = '2026-12-02'
  assert.equal(defaultEffectiveDay({ oldValue: 500, newValue: 600, kind: 'rate' }, today), '2026-12-09')
  assert.equal(defaultEffectiveDay({ oldValue: 500, newValue: 1000, kind: 'floor' }, today), '2026-12-09')
  assert.equal(defaultEffectiveDay({ oldValue: 600, newValue: 500, kind: 'rate' }, today), today)
  assert.equal(defaultEffectiveDay({ oldValue: 500, newValue: 500, kind: 'rate' }, today), today)
  // A first value (no rate before) applies today; so does taking an override away.
  assert.equal(defaultEffectiveDay({ oldValue: null, newValue: 800, kind: 'rate' }, today), today)
  assert.equal(defaultEffectiveDay({ oldValue: 300, newValue: null, kind: 'rate' }, today), today)
  // Across a month end.
  assert.equal(defaultEffectiveDay({ oldValue: 1, newValue: 2, kind: 'rate' }, '2026-12-28'), '2027-01-04')
})

test('the Nepal day, and the moment a dated change takes effect', () => {
  assert.equal(nepalToday(at('2026-12-05T18:05:00Z')), '2026-12-05')
  assert.equal(nepalToday(at('2026-12-05T18:20:00Z')), '2026-12-06')
  assert.equal(addDays('2026-02-27', 2), '2026-03-01')
  const now = at('2026-12-02T06:00:00Z')
  // Today, or nothing: at once.
  assert.deepEqual(effectiveAtFor(undefined, now), { at: now, now: true })
  assert.deepEqual(effectiveAtFor('2026-12-02', now), { at: now, now: true })
  // A day ahead starts at midnight in Nepal: 18:15 UTC the day before.
  assert.deepEqual(effectiveAtFor('2026-12-09', now), { at: at('2026-12-08T18:15:00Z'), now: false })
  assert.ok('error' in effectiveAtFor('2026-12-01', now))
  assert.ok('error' in effectiveAtFor('2026-13-01', now))
  assert.ok('error' in effectiveAtFor('9 December', now))
  assert.ok('error' in effectiveAtFor('2027-12-09', now), 'more than 90 days ahead')
})
