import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseDraft, confirmCode, newCode, canConfirm, totalMoved, pickOption, summaryText, refusalText, nepalDayStart,
  emptyDraft, MAX_LINES, SUMMARY_TTL_MS,
} from './order-draft.ts'

const NOW = new Date('2026-12-22T10:00:00Z')
const LIMITS = { maxTotal: 10000, maxPerDay: 2 }
const line = (n = 1) => ({ productId: `p${n}`, variantId: null, slug: `s${n}`, name: `Item ${n}`, quantity: 1 })
const shown = (over = {}) => ({ code: '4821', total: 775, subtotal: 675, delivery: 100, discount: 0, deliveryLabel: 'Pick & Drop', at: NOW.toISOString(), ...over })
const draft = (over = {}) => ({ ...emptyDraft(), lines: [line()], name: 'Ram', phone: '9800000000', address: 'Sitapaila, Kathmandu', shown: shown(), ...over })

test('confirmCode: only a message that is exactly CONFIRM and four digits', () => {
  assert.equal(confirmCode('confirm 4821'), '4821')
  assert.equal(confirmCode('  CONFIRM #4821 '), '4821')
  assert.equal(confirmCode('Confirm\t4821'), '4821')
  for (const t of ['confirm 48211', 'confirm 482', 'please confirm 4821', 'confirm', 'confirm 4821 now', 'confirm४८२१', '', 'CONFIRM4821']) {
    assert.equal(confirmCode(t), null, t)
  }
  assert.equal(confirmCode(undefined), null)
})

test('newCode: always four digits', () => {
  assert.equal(newCode(() => 0), '1000')
  assert.equal(newCode(() => 0.999999), '9999')
  assert.equal(newCode(() => 1), '9999')
  assert.match(newCode(), /^\d{4}$/)
})

test('canConfirm: every refusal, then ok', () => {
  const why = (d, code = '4821', today = 0, now = NOW) => { const r = canConfirm(d, code, now, LIMITS, today); return r.ok ? 'ok' : r.why }
  assert.equal(why(draft({ shown: null })), 'none')
  assert.equal(why(draft({ lines: [] })), 'none')
  assert.equal(why(draft(), '1111'), 'code')
  assert.equal(why(draft(), '4821', 0, new Date(NOW.getTime() + SUMMARY_TTL_MS + 1000)), 'expired')
  assert.equal(why(draft({ shown: shown({ at: 'nonsense' }) })), 'expired')
  assert.equal(why(draft({ claimedAt: NOW.toISOString() })), 'claimed')
  assert.equal(why(draft({ placedOrderId: 'o1' })), 'placed')
  assert.equal(why(draft({ placedOrderId: 'o1' }), '0000'), 'placed')
  assert.equal(why(draft({ shown: shown({ total: 10001 }) })), 'max_total')
  assert.equal(why(draft({ shown: shown({ total: 10000 }) })), 'ok')
  assert.equal(why(draft(), '4821', 2), 'max_day')
  assert.equal(why(draft(), '4821', 1), 'ok')
  assert.equal(why(draft(), '4821', 0, new Date(NOW.getTime() + SUMMARY_TTL_MS - 1000)), 'ok')
})

test('totalMoved: under a rupee is rounding', () => {
  assert.equal(totalMoved(775, 775), false)
  assert.equal(totalMoved(775, 775.4), false)
  assert.equal(totalMoved(775, 776), true)
  assert.equal(totalMoved(775, 774), true)
  assert.equal(totalMoved(775, NaN), true)
})

test('pickOption: cheapest that is not Express or store pickup', () => {
  const opts = [
    { id: 'pnd-express', provider: 'PICKNDROP', finalCharge: 0 },
    { id: 'store-pickup', provider: 'STORE_PICKUP', finalCharge: 50 },
    { id: 'pathao', provider: 'PATHAO', finalCharge: 120 },
    { id: 'pnd', provider: 'PICKNDROP', finalCharge: 100 },
  ]
  assert.equal(pickOption(opts).id, 'pnd')
  assert.equal(pickOption(opts.slice(0, 2)), null)
  assert.equal(pickOption([]), null)
  assert.equal(pickOption([{ id: 'x', provider: 'COURIER', finalCharge: NaN }]), null)
})

test('parseDraft: malformed input is dropped, never thrown on', () => {
  assert.deepEqual(parseDraft(null), emptyDraft())
  assert.deepEqual(parseDraft('x'), emptyDraft())
  assert.deepEqual(parseDraft([]), emptyDraft())
  const many = Array.from({ length: 8 }, (_, i) => line(i))
  const d = parseDraft({ lines: [{ ...line(), quantity: 0 }, { ...line(), quantity: 6 }, { ...line(), productId: '' }, ...many], shown: { code: '48a1', total: 1 }, phone: 9 })
  assert.equal(d.lines.length, MAX_LINES)
  assert.equal(d.shown, null)
  assert.equal(d.phone, '')
  const ok = parseDraft(JSON.parse(JSON.stringify(draft())))
  assert.deepEqual(ok, draft())
})

test('summaryText: server-written lines and the confirm line', () => {
  const t = summaryText({
    lines: [{ name: 'Period Belt', quantity: 1, lineTotal: 675 }], subtotal: 675, delivery: 100, deliveryLabel: 'Pick & Drop',
    discount: 0, total: 775, name: 'Ram', phone: '9800000000', address: 'Sitapaila, Kathmandu', code: '4821',
  })
  assert.ok(t.includes('1 x Period Belt: Rs 675'))
  assert.ok(t.includes('Delivery (Pick & Drop): Rs 100'))
  assert.ok(t.includes('Total: Rs 775'))
  assert.ok(t.includes('Payment: Cash on delivery'))
  assert.ok(t.includes('Deliver to: Ram, 9800000000'))
  assert.ok(t.endsWith('Reply CONFIRM 4821 to place this order.'))
  assert.ok(!t.includes('Discount'))
  const free = summaryText({ lines: [], subtotal: 6000, delivery: 0, deliveryLabel: '', discount: 200, total: 5800, name: 'A', phone: '1', address: 'x', code: '1000' })
  assert.ok(free.includes('Delivery: Free'))
  assert.ok(free.includes('Discount: - Rs 200'))
})

test('refusalText: every reason has plain words, limits named', () => {
  for (const w of ['none', 'code', 'expired', 'claimed', 'placed', 'max_total', 'max_day']) assert.ok(refusalText(w, LIMITS).length > 20, w)
  assert.ok(refusalText('max_total', LIMITS).includes('Rs 10,000'))
  assert.ok(refusalText('max_day', LIMITS).includes('2 chat orders'))
})

test('nepalDayStart: midnight in Nepal is 18:15 UTC the day before', () => {
  assert.equal(nepalDayStart(new Date('2026-12-22T20:00:00Z')).toISOString(), '2026-12-22T18:15:00.000Z')
  assert.equal(nepalDayStart(new Date('2026-12-22T18:14:59Z')).toISOString(), '2026-12-21T18:15:00.000Z')
})
