import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  STAGES, ACTIONS, ACTORS, FORGIVEN, SELLER_REASONS, statusFor, transition, acceptBy, handOverBy, due,
  customerMayCancel, customerStage, needsCourierCancel, TIMELINE_TEXT, contactFor, buyerKeyOf,
  WITH_COURIER, PACKED_NO_CANCEL,
} from './lifecycle.ts'
import * as wt from '../../../scripts/vendor/working-time.mjs'
import { buyerKeyOf as dayBuyerKeyOf } from '../catalog/shop-state.ts'

// One test per row of the spec's lifecycle table, then the deadlines, the wording and the masking.

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

const o = (stage, extra = {}) => ({ stage, settlement: 'HELD', hasShipment: false, evidence: null, late: false, reviewReason: null, ...extra })
const courier = (stage, extra = {}) => o(stage, { hasShipment: true, evidence: 'COURIER', ...extra })
const manual = (stage, extra = {}) => o(stage, { hasShipment: true, evidence: 'MANUAL', ...extra })
const ok = r => { assert.equal(r.ok, true, r.ok ? '' : `refused: ${r.error}`); return r }
const refused = r => { assert.equal(r.ok, false, 'expected a refusal'); assert.equal(r.same, false, 'a refusal, not a repeat'); return r }

const npt = s => new Date(`${s}:00+05:45`)
const S = { acceptHours: 24, handoverDays: 3, manualCloseDays: 15, courierSilentDays: 10, holidays: [] }
const DAY = 86_400_000

test('a manager accepts a new order: accepted, counted, no ledger', () => {
  for (const actor of ['owner', 'manager']) {
    const r = ok(transition(o('NEW'), 'accept', actor))
    assert.equal(r.stage, 'ACCEPTED'); assert.equal(r.count, 'record'); assert.equal(r.ledger, null)
    assert.equal(r.settlement, 'HELD'); assert.equal(r.raw, 'accepted_by_seller')
  }
})

test('a packer cannot accept', () => {
  refused(transition(o('NEW'), 'accept', 'packer'))
  refused(transition(o('NEW'), 'accept', 'customer'))
})

test('a seller rejects a new order with a reason: cancelled by the seller, released, restocked, not counted', () => {
  const r = ok(transition(o('NEW'), 'reject', 'manager', 'OUT_OF_STOCK'))
  assert.equal(r.stage, 'CANCELLED'); assert.equal(r.cancelledBy, 'SELLER'); assert.equal(r.ledger, 'HOLD_RELEASE')
  assert.equal(r.settlement, 'RELEASED'); assert.equal(r.restock, true); assert.equal(r.count, null)
  refused(transition(o('NEW'), 'reject', 'manager'))
  refused(transition(o('NEW'), 'reject', 'manager', 'BORED'))
  refused(transition(o('NEW'), 'reject', 'packer', 'OUT_OF_STOCK'))
})

test('a new order past its accept time is cancelled by the system and its hold released', () => {
  const r = ok(transition(o('NEW'), 'accept-timeout', 'system'))
  assert.equal(r.stage, 'CANCELLED'); assert.equal(r.cancelledBy, 'SYSTEM'); assert.equal(r.ledger, 'HOLD_RELEASE')
  assert.equal(r.restock, true); assert.equal(r.raw, 'cancelled_no_response')
  refused(transition(o('ACCEPTED'), 'accept-timeout', 'system'))
  refused(transition(o('NEW'), 'accept-timeout', 'owner'))
})

test('a customer cancels an accepted order: released, restocked, the day count given back', () => {
  const r = ok(transition(o('ACCEPTED'), 'customer-cancel', 'customer'))
  assert.equal(r.stage, 'CANCELLED'); assert.equal(r.cancelledBy, 'CUSTOMER'); assert.equal(r.ledger, 'HOLD_RELEASE')
  assert.equal(r.restock, true); assert.equal(r.count, 'release')
  const n = ok(transition(o('NEW'), 'customer-cancel', 'customer'))
  assert.equal(n.count, null, 'a new order was never counted')
})

test('a customer cannot cancel a packed order', () => {
  const r = refused(transition(o('PACKED'), 'customer-cancel', 'customer'))
  assert.equal(r.error, PACKED_NO_CANCEL)
  assert.equal(refused(transition(courier('HANDED_OVER'), 'customer-cancel', 'customer')).error, WITH_COURIER)
})

test('a customer can cancel a packed order that is late', () => {
  const r = ok(transition(o('PACKED', { late: true }), 'customer-cancel', 'customer'))
  assert.equal(r.stage, 'CANCELLED'); assert.equal(r.count, 'release')
})

test('a packer packs an accepted order', () => {
  for (const actor of ['owner', 'manager', 'packer']) {
    const r = ok(transition(o('ACCEPTED'), 'pack', actor))
    assert.equal(r.stage, 'PACKED'); assert.equal(r.ledger, null); assert.equal(r.raw, 'packed')
  }
  refused(transition(o('NEW'), 'pack', 'packer'))
})

test('a seller cancels an accepted or packed order with a reason: released, restocked, the day count given back', () => {
  for (const stage of ['ACCEPTED', 'PACKED']) {
    const r = ok(transition(o(stage), 'seller-cancel', 'owner', 'CANNOT_SHIP'))
    assert.equal(r.stage, 'CANCELLED'); assert.equal(r.cancelledBy, 'SELLER'); assert.equal(r.count, 'release')
    assert.equal(r.restock, true); assert.equal(r.ledger, 'HOLD_RELEASE')
  }
  refused(transition(o('ACCEPTED'), 'seller-cancel', 'packer', 'CANNOT_SHIP'))
  refused(transition(o('ACCEPTED'), 'seller-cancel', 'owner'))
  assert.equal(refused(transition(manual('HANDED_OVER'), 'seller-cancel', 'owner', 'CANNOT_SHIP')).error, WITH_COURIER)
})

test('hand-over without a shipment is refused', () => {
  refused(transition(o('PACKED'), 'hand-over', 'packer'))
  const r = ok(transition(manual('PACKED'), 'hand-over', 'packer'))
  assert.equal(r.stage, 'HANDED_OVER'); assert.equal(r.raw, 'handed_to_courier')
})

test('a courier pickup moves an accepted order straight to handed over', () => {
  for (const stage of ['ACCEPTED', 'PACKED']) {
    const r = ok(transition(courier(stage), 'courier-pickup', 'courier'))
    assert.equal(r.stage, 'HANDED_OVER'); assert.equal(r.ledger, null)
  }
  refused(transition(manual('PACKED'), 'courier-pickup', 'courier'))
  refused(transition(courier('PACKED'), 'courier-pickup', 'owner'))
})

test('courier delivered charges the commission', () => {
  const r = ok(transition(courier('HANDED_OVER'), 'courier-delivered', 'courier'))
  assert.equal(r.stage, 'DELIVERED'); assert.equal(r.ledger, 'COMMISSION_CHARGE'); assert.equal(r.settlement, 'CHARGED')
  assert.equal(r.restock, false)
})

test('courier returned releases the hold and restocks', () => {
  const r = ok(transition(courier('HANDED_OVER'), 'courier-returned', 'courier', undefined, 'CUSTOMER'))
  assert.equal(r.stage, 'RETURNED'); assert.equal(r.ledger, 'HOLD_RELEASE'); assert.equal(r.settlement, 'RELEASED')
  assert.equal(r.restock, true); assert.equal(r.fault, 'CUSTOMER')
})

test('a hand-entered order marked delivered by the owner is charged', () => {
  const r = ok(transition(manual('HANDED_OVER'), 'mark-delivered', 'owner'))
  assert.equal(r.stage, 'DELIVERED'); assert.equal(r.ledger, 'COMMISSION_CHARGE'); assert.equal(r.settlement, 'CHARGED')
  refused(transition(manual('HANDED_OVER'), 'mark-delivered', 'packer'))
})

test('a hand-entered return goes to review and moves no money', () => {
  const r = ok(transition(manual('HANDED_OVER'), 'report-returned', 'manager', undefined, 'CUSTOMER'))
  assert.equal(r.stage, 'RETURNED'); assert.equal(r.settlement, 'REVIEW'); assert.equal(r.reviewReason, 'RETURN_CLAIM')
  assert.equal(r.ledger, null); assert.equal(r.fault, 'CUSTOMER')
})

test('the admin releases a return in review', () => {
  const r = ok(transition(manual('RETURNED', { settlement: 'REVIEW', reviewReason: 'RETURN_CLAIM' }), 'admin-release', 'admin'))
  assert.equal(r.stage, 'RETURNED'); assert.equal(r.settlement, 'RELEASED'); assert.equal(r.ledger, 'HOLD_RELEASE')
  assert.equal(r.reviewReason, null)
  refused(transition(manual('RETURNED', { settlement: 'RELEASED' }), 'admin-charge', 'admin'))
  refused(transition(manual('RETURNED', { settlement: 'REVIEW', reviewReason: 'RETURN_CLAIM' }), 'admin-release', 'owner'))
})

test('the admin charges a return in review', () => {
  const r = ok(transition(manual('RETURNED', { settlement: 'REVIEW', reviewReason: 'RETURN_CLAIM' }), 'admin-charge', 'admin'))
  assert.equal(r.stage, 'RETURNED'); assert.equal(r.settlement, 'CHARGED'); assert.equal(r.ledger, 'COMMISSION_CHARGE')
  assert.equal(r.reviewReason, null)
})

test('mark-delivered on a courier-proven shipment is refused', () => {
  refused(transition(courier('HANDED_OVER'), 'mark-delivered', 'owner'))
  refused(transition(courier('HANDED_OVER'), 'report-returned', 'owner'))
  refused(transition(o('HANDED_OVER'), 'mark-delivered', 'owner'))
})

test('the admin cancels an open order before hand-over, and sets the outcome of one after', () => {
  for (const stage of ['NEW', 'ACCEPTED', 'PACKED']) {
    const r = ok(transition(o(stage), 'admin-cancel', 'admin'))
    assert.equal(r.stage, 'CANCELLED'); assert.equal(r.cancelledBy, 'ADMIN'); assert.equal(r.ledger, 'HOLD_RELEASE')
    assert.equal(r.count, stage === 'NEW' ? null : 'release')
  }
  refused(transition(manual('HANDED_OVER'), 'admin-cancel', 'admin'))
  assert.equal(ok(transition(manual('HANDED_OVER'), 'admin-delivered', 'admin')).ledger, 'COMMISSION_CHARGE')
  const back = ok(transition(manual('HANDED_OVER'), 'admin-returned', 'admin', undefined, 'SELLER'))
  assert.equal(back.stage, 'RETURNED'); assert.equal(back.ledger, 'HOLD_RELEASE'); assert.equal(back.restock, true); assert.equal(back.fault, 'SELLER')
  refused(transition(o('NEW'), 'admin-delivered', 'admin'))
})

test('a seller cancel and a reject accept only the listed reasons, and two of them are forgiven', () => {
  assert.deepEqual([...SELLER_REASONS], ['OUT_OF_STOCK', 'CANNOT_SHIP', 'UNREACHABLE', 'SUSPECTED_FAKE'])
  assert.deepEqual([...FORGIVEN], ['UNREACHABLE', 'SUSPECTED_FAKE'])
  const r = ok(transition(o('NEW'), 'reject', 'owner', 'SUSPECTED_FAKE'))
  assert.equal(r.stage, 'CANCELLED')
})

const RANK = { NEW: 0, ACCEPTED: 1, PACKED: 2, HANDED_OVER: 3, DELIVERED: 4, RETURNED: 4, CANCELLED: 4 }
const ENDED = new Set(['DELIVERED', 'RETURNED', 'CANCELLED'])
const SHAPES = stage => [
  o(stage), o(stage, { late: true }), manual(stage), courier(stage),
  courier(stage, { settlement: 'REVIEW', reviewReason: 'COURIER_SILENT' }),
  manual(stage, { settlement: 'REVIEW', reviewReason: 'RETURN_CLAIM' }),
  courier(stage, { settlement: 'RELEASED', reviewReason: 'LATE_DELIVERED' }),
  o(stage, { settlement: 'NONE' }), courier(stage, { settlement: 'NONE' }),
]
const REASON = { reject: 'OUT_OF_STOCK', 'seller-cancel': 'CANNOT_SHIP' }

test('no action moves a stage backwards', () => {
  for (const stage of STAGES) for (const shape of SHAPES(stage)) for (const action of ACTIONS) for (const actor of ACTORS) {
    const r = transition(shape, action, actor, REASON[action])
    if (!r.ok) continue
    const label = `${action} by ${actor} from ${stage}`
    if (ENDED.has(stage)) {
      assert.ok(r.stage === stage || (action === 'admin-late-delivered' && r.stage === 'DELIVERED'), `${label} gave ${r.stage}`)
    } else {
      assert.ok(RANK[r.stage] >= RANK[stage], `${label} gave ${r.stage}`)
    }
  }
})

test('every action repeated on its own result is same, not an error', () => {
  let checked = 0
  for (const stage of STAGES) for (const shape of SHAPES(stage)) for (const action of ACTIONS) for (const actor of ACTORS) {
    const r = transition(shape, action, actor, REASON[action], 'UNKNOWN')
    if (!r.ok) continue
    const after = {
      ...shape, stage: r.stage, settlement: r.settlement,
      reviewReason: r.reviewReason === undefined ? shape.reviewReason : r.reviewReason,
    }
    const again = transition(after, action, actor, REASON[action], 'UNKNOWN')
    assert.equal(again.ok, false, `${action} by ${actor} from ${stage} repeated changed something again`)
    assert.equal(again.same, true, `${action} by ${actor} from ${stage} repeated: ${again.error}`)
    checked++
  }
  assert.ok(checked > 100, `checked ${checked}`)
})

test('an order status exists for every stage and returned reads as cancelled', () => {
  assert.deepEqual(STAGES.map(statusFor), ['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'CANCELLED'])
  assert.deepEqual([...STAGES], ['NEW', 'ACCEPTED', 'PACKED', 'HANDED_OVER', 'DELIVERED', 'RETURNED', 'CANCELLED'])
})

test('accept by is 24 working hours after placing: Monday 10:00 gives Tuesday 10:00, Friday 18:00 gives Sunday 18:00', () => {
  const s = { acceptHours: 24, holidays: [] }
  assert.equal(acceptBy(npt('2026-12-07T10:00'), s, wt).getTime(), npt('2026-12-08T10:00').getTime())
  assert.equal(acceptBy(npt('2026-12-04T18:00'), s, wt).getTime(), npt('2026-12-06T18:00').getTime())
})

test('a listed holiday pushes the accept time on by a day', () => {
  const s = { acceptHours: 24, holidays: ['2026-12-08'] }
  assert.equal(acceptBy(npt('2026-12-07T10:00'), s, wt).getTime(), npt('2026-12-09T10:00').getTime())
})

const base = {
  stage: 'NEW', settlement: 'HELD', reviewReason: null, acceptBy: npt('2026-12-08T10:00'), remindedAt: null,
  placedAt: npt('2026-12-07T10:00'), acceptedAt: null, handOverBy: null, handedOverAt: null, lastCourierEventAt: null,
  evidence: null, late: false,
}

test('an accepted order three working days old is late and six working days old times out', () => {
  const acceptedAt = npt('2026-12-07T10:00')
  const hob = handOverBy(acceptedAt, { handoverDays: 3, holidays: [] }, wt)
  assert.equal(hob.getTime(), npt('2026-12-10T10:00').getTime())
  const a = { ...base, stage: 'ACCEPTED', acceptedAt, handOverBy: hob }
  assert.equal(due(a, npt('2026-12-10T09:59'), S, wt), null)
  assert.equal(due(a, npt('2026-12-10T10:01'), S, wt), 'late')
  assert.equal(due({ ...a, late: true }, npt('2026-12-11T10:00'), S, wt), null)
  // Six working days: Saturday the 12th does not count, so the following Monday.
  assert.equal(due({ ...a, late: true, stage: 'PACKED' }, npt('2026-12-14T09:59'), S, wt), null)
  assert.equal(due({ ...a, late: true, stage: 'PACKED' }, npt('2026-12-14T10:01'), S, wt), 'handover-timeout')
})

test('a change to the hand-over days after acceptance moves neither the late flag nor the timeout', () => {
  const acceptedAt = npt('2026-12-07T10:00')
  const hob = handOverBy(acceptedAt, { handoverDays: 3, holidays: [] }, wt)
  const a = { ...base, stage: 'ACCEPTED', acceptedAt, handOverBy: hob }
  // Lowered to 1 the next day: the seller still has until Thursday, and it times out on the same Monday.
  const lower = { ...S, handoverDays: 1 }
  assert.equal(due(a, npt('2026-12-09T10:01'), lower, wt), null, 'not cancelled before the deadline the seller was given')
  assert.equal(due(a, npt('2026-12-10T10:01'), lower, wt), 'late')
  assert.equal(due({ ...a, late: true }, npt('2026-12-14T09:59'), lower, wt), null)
  assert.equal(due({ ...a, late: true }, npt('2026-12-14T10:01'), lower, wt), 'handover-timeout')
  // Raised to 7: the timeout stays at twice the stored days.
  const higher = { ...S, handoverDays: 7 }
  assert.equal(due({ ...a, late: true }, npt('2026-12-14T09:59'), higher, wt), null)
  assert.equal(due({ ...a, late: true }, npt('2026-12-14T10:01'), higher, wt), 'handover-timeout')
  // An order with no stored deadline falls back to the current settings.
  const old = { ...a, handOverBy: null, late: true }
  assert.equal(due(old, npt('2026-12-09T10:01'), lower, wt), 'handover-timeout')
})

test('a reminder is due once, when a quarter of the accept window is left', () => {
  assert.equal(due(base, npt('2026-12-08T03:59'), S, wt), null)
  assert.equal(due(base, npt('2026-12-08T04:00'), S, wt), 'remind')
  assert.equal(due({ ...base, remindedAt: npt('2026-12-08T04:00') }, npt('2026-12-08T05:00'), S, wt), null)
  assert.equal(due({ ...base, remindedAt: npt('2026-12-08T04:00') }, npt('2026-12-08T10:00'), S, wt), 'accept-timeout')
  assert.equal(due(base, npt('2026-12-08T10:00'), S, wt), 'accept-timeout')
})

test('a hand-entered shipment handed over 15 days ago closes as delivered; a courier one is never closed by the clock', () => {
  const now = npt('2026-12-30T10:00')
  const m = { ...base, stage: 'HANDED_OVER', evidence: 'MANUAL', handedOverAt: new Date(now.getTime() - 15 * DAY) }
  assert.equal(due(m, now, S, wt), 'manual-close')
  assert.equal(due({ ...m, handedOverAt: new Date(now.getTime() - 14 * DAY) }, now, S, wt), null)
  const c = { ...m, evidence: 'COURIER', lastCourierEventAt: new Date(now.getTime() - DAY) }
  assert.equal(due(c, now, S, wt), null)
  assert.equal(due({ ...c, settlement: 'REVIEW', reviewReason: 'COURIER_SILENT', lastCourierEventAt: new Date(now.getTime() - 90 * DAY) }, now, S, wt), null)
})

test('a courier shipment with no courier news for 10 days is courier-silent, and with news 9 days ago is not', () => {
  const now = npt('2026-12-30T10:00')
  const c = { ...base, stage: 'HANDED_OVER', evidence: 'COURIER', handedOverAt: new Date(now.getTime() - 20 * DAY) }
  assert.equal(due({ ...c, lastCourierEventAt: new Date(now.getTime() - 10 * DAY) }, now, S, wt), 'courier-silent')
  assert.equal(due({ ...c, lastCourierEventAt: new Date(now.getTime() - 9 * DAY) }, now, S, wt), null)
  assert.equal(due({ ...c, lastCourierEventAt: null }, now, S, wt), 'courier-silent', 'counted from the hand-over without news')
})

test('courier-silent puts a held order in review with its reason and moves no money', () => {
  const r = ok(transition(courier('HANDED_OVER'), 'courier-silent', 'system'))
  assert.equal(r.stage, 'HANDED_OVER'); assert.equal(r.settlement, 'REVIEW'); assert.equal(r.reviewReason, 'COURIER_SILENT')
  assert.equal(r.ledger, null)
  refused(transition(manual('HANDED_OVER'), 'courier-silent', 'system'))
})

test("the admin decides a silent shipment as lost: returned, courier's fault, hold released, stock not put back", () => {
  const r = ok(transition(courier('HANDED_OVER', { settlement: 'REVIEW', reviewReason: 'COURIER_SILENT' }), 'admin-lost', 'admin'))
  assert.equal(r.stage, 'RETURNED'); assert.equal(r.fault, 'COURIER'); assert.equal(r.ledger, 'HOLD_RELEASE')
  assert.equal(r.settlement, 'RELEASED'); assert.equal(r.restock, false); assert.equal(r.reviewReason, null)
  refused(transition(courier('HANDED_OVER'), 'admin-lost', 'admin'))
  const d = ok(transition(courier('HANDED_OVER', { settlement: 'REVIEW', reviewReason: 'COURIER_SILENT' }), 'admin-delivered', 'admin'))
  assert.equal(d.ledger, 'COMMISSION_CHARGE'); assert.equal(d.reviewReason, null)
})

test('the seller may report a silent parcel lost; a packer may not', () => {
  for (const actor of ['owner', 'manager']) {
    const r = ok(transition(courier('HANDED_OVER'), 'report-lost', actor))
    assert.equal(r.settlement, 'REVIEW'); assert.equal(r.reviewReason, 'COURIER_SILENT'); assert.equal(r.ledger, null)
  }
  refused(transition(courier('HANDED_OVER'), 'report-lost', 'packer'))
})

test('a delivered that arrives while the order is still packed ends delivered and charged once', () => {
  const r = ok(transition(courier('PACKED'), 'courier-delivered', 'courier'))
  assert.equal(r.stage, 'DELIVERED'); assert.equal(r.ledger, 'COMMISSION_CHARGE')
  const again = transition(courier('DELIVERED', { settlement: r.settlement }), 'courier-delivered', 'courier')
  assert.equal(again.ok, false); assert.equal(again.same, true)
})

test('a returned that arrives while the order is accepted ends returned and released', () => {
  const r = ok(transition(courier('ACCEPTED'), 'courier-returned', 'courier'))
  assert.equal(r.stage, 'RETURNED'); assert.equal(r.ledger, 'HOLD_RELEASE'); assert.equal(r.restock, true)
})

test('courier-delivered on a hand-entered shipment is refused from every stage', () => {
  for (const stage of ['NEW', 'ACCEPTED', 'PACKED', 'HANDED_OVER', 'RETURNED', 'CANCELLED']) {
    refused(transition(manual(stage), 'courier-delivered', 'courier'))
    refused(transition(manual(stage), 'courier-returned', 'courier'))
  }
})

test('a delivered after the order was returned is flagged late-delivered and moves no money', () => {
  for (const stage of ['RETURNED', 'CANCELLED']) {
    const r = ok(transition(courier(stage, { settlement: 'RELEASED' }), 'flag-late-delivered', 'courier'))
    assert.equal(r.stage, stage); assert.equal(r.settlement, 'RELEASED'); assert.equal(r.reviewReason, 'LATE_DELIVERED')
    assert.equal(r.ledger, null)
  }
  refused(transition(manual('RETURNED', { settlement: 'RELEASED' }), 'flag-late-delivered', 'courier'))
})

test('the admin confirms a late delivery: delivered, a late charge, stock taken down', () => {
  const r = ok(transition(courier('RETURNED', { settlement: 'RELEASED', reviewReason: 'LATE_DELIVERED' }), 'admin-late-delivered', 'admin'))
  assert.equal(r.stage, 'DELIVERED'); assert.equal(r.ledger, 'LATE_CHARGE'); assert.equal(r.unstock, true)
  assert.equal(r.settlement, 'RELEASED', 'the hold stays released; the late charge is its own entry')
  assert.equal(r.reviewReason, null)
  refused(transition(courier('RETURNED', { settlement: 'RELEASED' }), 'admin-late-delivered', 'admin'))
})

test('an order at a rate of 0 is placed, accepted, delivered and cancelled with no ledger action in any transition', () => {
  for (const stage of STAGES) for (const shape of SHAPES(stage).filter(s => s.settlement === 'NONE')) for (const action of ACTIONS) for (const actor of ACTORS) {
    const r = transition(shape, action, actor, REASON[action])
    if (!r.ok) continue
    assert.equal(r.ledger, null, `${action} by ${actor} from ${stage}`)
    assert.equal(r.settlement, 'NONE', `${action} by ${actor} from ${stage}`)
  }
  const path = [['accept', 'owner'], ['pack', 'packer']]
  let cur = o('NEW', { settlement: 'NONE' })
  for (const [a, who] of path) cur = { ...cur, stage: ok(transition(cur, a, who)).stage }
  cur = { ...cur, hasShipment: true, evidence: 'MANUAL' }
  cur = { ...cur, stage: ok(transition(cur, 'hand-over', 'packer')).stage }
  const end = ok(transition(cur, 'mark-delivered', 'owner'))
  assert.equal(end.stage, 'DELIVERED'); assert.equal(end.ledger, null)
  assert.equal(ok(transition(o('ACCEPTED', { settlement: 'NONE' }), 'customer-cancel', 'customer')).ledger, null)
})

test('every cancelling action on an order with a live courier booking needs the courier asked first, and none without one', () => {
  const cancelling = ['reject', 'seller-cancel', 'customer-cancel', 'accept-timeout', 'handover-timeout', 'admin-cancel']
  for (const action of ACTIONS) {
    assert.equal(needsCourierCancel({ stage: 'PACKED', hasLiveCourierShipment: true }, action), cancelling.includes(action), action)
    assert.equal(needsCourierCancel({ stage: 'PACKED', hasLiveCourierShipment: false }, action), false, action)
  }
})

test('every raw status a transition can write has a fixed timeline sentence', () => {
  const raws = new Set()
  for (const stage of STAGES) for (const shape of SHAPES(stage)) for (const action of ACTIONS) for (const actor of ACTORS) {
    const r = transition(shape, action, actor, REASON[action])
    if (r.ok) raws.add(r.raw)
  }
  for (const raw of raws) assert.ok(typeof TIMELINE_TEXT[raw] === 'string' && TIMELINE_TEXT[raw].length > 3, raw)
  for (const raw of ['placed', 'ledger_refused', 'shipment_entered', 'address_changed']) assert.ok(TIMELINE_TEXT[raw], raw)
  assert.ok(raws.size >= 12, `${raws.size} raw statuses`)
})

test('a customer may cancel while new or accepted, and once late before hand-over', () => {
  assert.deepEqual(STAGES.map(s => customerMayCancel(s, false)), [true, true, false, false, false, false, false])
  assert.deepEqual(STAGES.map(s => customerMayCancel(s, true)), [true, true, true, false, false, false, false])
})

test("the customer's words for each stage", () => {
  assert.equal(customerStage('NEW'), 'Waiting for the seller to accept')
  assert.equal(customerStage('HANDED_OVER'), 'With the courier')
  assert.equal(customerStage('HANDED_OVER', { attemptFailed: true }), 'Delivery attempt failed, the courier will try again')
  assert.equal(customerStage('HANDED_OVER', { reviewReason: 'COURIER_SILENT' }), 'Delayed with the courier')
  assert.equal(customerStage('RETURNED'), 'Returned to the seller')
  assert.equal(customerStage('CANCELLED'), 'Cancelled')
  for (const s of STAGES) assert.ok(customerStage(s).length > 3)
})

test('phone and address are masked 31 days after closing and whole at 29', () => {
  const closedAt = npt('2026-12-01T10:00')
  const c = { name: 'Chartest Buyer', phone: '9800000012', address: 'Tole 1, Kathmandu', closedAt }
  const whole = contactFor(c, new Date(closedAt.getTime() + 29 * DAY))
  assert.equal(whole.phone, '9800000012'); assert.equal(whole.address, 'Tole 1, Kathmandu')
  const masked = contactFor(c, new Date(closedAt.getTime() + 31 * DAY))
  assert.equal(masked.name, 'Chartest Buyer')
  assert.ok(!masked.phone.includes('98000000'), masked.phone)
  assert.ok(!masked.address.includes('Tole'), masked.address)
  assert.equal(contactFor({ ...c, closedAt: null }, new Date(closedAt.getTime() + 400 * DAY)).phone, '9800000012')
})

test('the buyer key is the account id, else phone: and the digits, else null', () => {
  assert.equal(buyerKeyOf('user-1', '9800000012'), 'user-1')
  assert.equal(buyerKeyOf(null, '+977 980-000-0012'), 'phone:9800000012')
  assert.equal(buyerKeyOf(null, ''), null)
  assert.equal(buyerKeyOf(null, null), null)
  for (const [u, p] of [['u', 'x'], [null, '+977 98 0000 0012'], [null, '0097798000000123'], [null, '']]) {
    assert.equal(buyerKeyOf(u, p), dayBuyerKeyOf(u, p), 'the same shape settleOrderCount builds')
  }
})

test('the vendor order modules never name notifyAdminStatusChange, sendOrderAlert, pushOrderEvent or pushToStaff', () => {
  for (const f of ['src/lib/vendor-orders/actions.ts', 'src/lib/vendor-orders/place.ts', 'src/lib/vendor-orders/notices.ts']) {
    const text = src(f)
    for (const name of ['notifyAdminStatusChange', 'sendOrderAlert', 'pushOrderEvent', 'pushToStaff']) {
      assert.ok(!text.includes(name), `${f} names ${name}`)
    }
  }
})

test('actions.ts writes a timeline comment only from TIMELINE_TEXT', () => {
  const text = src('src/lib/vendor-orders/actions.ts')
  const comments = [...text.matchAll(/\bcomment\s*:\s*([^,}\n]+)/g)].map(m => m[1].trim())
  assert.ok(comments.length >= 1, 'actions.ts writes timeline rows')
  for (const c of comments) assert.match(c, /^TIMELINE_TEXT(\[|\.\w+$)/, `a timeline comment from ${c}`)
  assert.ok(!/orderStatusLog\.(create|createMany)\([^)]*note/.test(text))
})

test('the customer cancel, package, address and guest-cancel routes read no switch and no scope', () => {
  for (const f of [
    'src/app/api/account/orders/[id]/cancel/route.ts',
    'src/app/api/account/orders/[id]/package/route.ts',
    'src/app/api/account/orders/[id]/update-address/route.ts',
    'src/app/api/track/cancel/route.ts',
  ]) {
    const text = src(f)
    for (const name of ['getShopScope', 'CHECKOUT_KEY', 'LIVE_KEY']) assert.ok(!text.includes(name), `${f} names ${name}`)
  }
})

test('the customer cancel route branches on the shop before the house body', () => {
  const text = src('src/app/api/account/orders/[id]/cancel/route.ts')
  const branch = text.indexOf('order.shopId')
  assert.ok(branch > 0, 'the route reads order.shopId')
  assert.ok(branch < text.indexOf('EDITABLE_STATUSES.has'), 'the branch comes before the house checks')
  assert.ok(branch < text.indexOf('restoreStockForOrder(order.id'), 'and before the house restock')
})

test('a hand-entered shipment takes a listed courier or a named other one, and a plain tracking number', async () => {
  const { checkShipment } = await import('./lifecycle.ts')
  const couriers = [{ key: 'NCM', name: 'Nepal Can Move', trackUrl: null }]
  assert.deepEqual(checkShipment({ carrier: 'NCM', trackingId: ' AB-1234 ' }, couriers), { carrierKey: 'NCM', carrierName: null, trackingId: 'AB-1234' })
  assert.deepEqual(checkShipment({ carrier: 'OTHER', carrierName: '  City  Riders ', trackingId: 'X123' }, couriers), { carrierKey: 'OTHER', carrierName: 'City Riders', trackingId: 'X123' })
  for (const bad of [
    { carrier: 'DHL', trackingId: 'AB1234' }, { carrier: 'OTHER', trackingId: 'AB1234' }, { carrier: 'OTHER', carrierName: 'x', trackingId: 'AB1234' },
    { carrier: 'NCM', trackingId: 'AB1' }, { carrier: 'NCM', trackingId: 'https://evil.example/x' }, { carrier: 'NCM', trackingId: 'A'.repeat(41) },
    { carrier: 'NCM' },
  ]) assert.ok('error' in checkShipment(bad, couriers), JSON.stringify(bad))
})
