// A vendor order's life, pure and import-free: the state machine, the deadlines, the customer's
// words, the fixed timeline sentences and the masking of an old order's contact. actions.ts applies
// what transition() decides; nothing else changes a stage. The spec's lifecycle table, row for row.

export type Stage = 'NEW' | 'ACCEPTED' | 'PACKED' | 'HANDED_OVER' | 'DELIVERED' | 'RETURNED' | 'CANCELLED'
export type Action = 'accept' | 'reject' | 'pack' | 'hand-over' | 'seller-cancel' | 'customer-cancel' | 'mark-delivered' | 'report-returned'
  | 'courier-pickup' | 'courier-delivered' | 'courier-returned' | 'accept-timeout' | 'handover-timeout' | 'manual-close'
  | 'courier-silent' | 'report-lost' | 'flag-late-delivered'
  | 'admin-cancel' | 'admin-delivered' | 'admin-returned' | 'admin-release' | 'admin-charge' | 'admin-lost' | 'admin-late-delivered'
export type Actor = 'customer' | 'owner' | 'manager' | 'packer' | 'courier' | 'system' | 'admin'
export type Ledger = 'COMMISSION_CHARGE' | 'HOLD_RELEASE' | 'LATE_CHARGE'

export const STAGES: readonly Stage[] = ['NEW', 'ACCEPTED', 'PACKED', 'HANDED_OVER', 'DELIVERED', 'RETURNED', 'CANCELLED']
export const ACTIONS: readonly Action[] = [
  'accept', 'reject', 'pack', 'hand-over', 'seller-cancel', 'customer-cancel', 'mark-delivered', 'report-returned',
  'courier-pickup', 'courier-delivered', 'courier-returned', 'accept-timeout', 'handover-timeout', 'manual-close',
  'courier-silent', 'report-lost', 'flag-late-delivered',
  'admin-cancel', 'admin-delivered', 'admin-returned', 'admin-release', 'admin-charge', 'admin-lost', 'admin-late-delivered',
]
export const ACTORS: readonly Actor[] = ['customer', 'owner', 'manager', 'packer', 'courier', 'system', 'admin']

/** A seller's cancel reasons; the first two of FORGIVEN never count against a shop for a first-time buyer. */
export const SELLER_REASONS = ['OUT_OF_STOCK', 'CANNOT_SHIP', 'UNREACHABLE', 'SUSPECTED_FAKE'] as const
export const FORGIVEN = ['UNREACHABLE', 'SUSPECTED_FAKE'] as const
export const FAULTS = ['SELLER', 'CUSTOMER', 'COURIER', 'UNKNOWN', 'NO_REASON'] as const

export const WITH_COURIER = 'This order is already with the courier.'
export const PACKED_NO_CANCEL = 'The seller has already packed this order. It can no longer be cancelled here.'
const NOT_YOURS = 'You cannot do that to this order.'
const ENDED_TEXT = 'This order has already ended.'
export const REASON_TEXT = 'Choose a reason from the list.'
const SAME_TEXT = 'Nothing to change.'

export type Transition =
  | { ok: true; stage: Stage; settlement: string; ledger: Ledger | null; restock: boolean; unstock: boolean; count: 'record' | 'release' | null; cancelledBy: string | null; reviewReason: string | null | undefined; fault?: string; raw: string }
  | { ok: false; same: boolean; error: string }

type OrderFacts = { stage: Stage; settlement: string; hasShipment: boolean; evidence: 'COURIER' | 'MANUAL' | null; late: boolean; reviewReason?: string | null }

const STATUS: Record<Stage, 'PENDING' | 'CONFIRMED' | 'PROCESSING' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED'> = {
  NEW: 'PENDING', ACCEPTED: 'CONFIRMED', PACKED: 'PROCESSING', HANDED_OVER: 'SHIPPED',
  DELIVERED: 'DELIVERED', RETURNED: 'CANCELLED', CANCELLED: 'CANCELLED',
}

/** The order status customers and both apps read for a stage. */
export function statusFor(stage: Stage): 'PENDING' | 'CONFIRMED' | 'PROCESSING' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' {
  return STATUS[stage]
}

const SELLER: Actor[] = ['owner', 'manager']
const FULFIL: Actor[] = ['owner', 'manager', 'packer']
const OPEN_AFTER_ACCEPT: Stage[] = ['ACCEPTED', 'PACKED', 'HANDED_OVER']
const ENDED: Stage[] = ['DELIVERED', 'RETURNED', 'CANCELLED']

const refuse = (error: string): Transition => ({ ok: false, same: false, error })
const same = (): Transition => ({ ok: false, same: true, error: SAME_TEXT })

/** The money side of settling a hold: a rate-0 order (NONE) moves nothing, ever. */
function settle(cur: string, kind: 'COMMISSION_CHARGE' | 'HOLD_RELEASE'): { settlement: string; ledger: Ledger | null } {
  if (cur === 'NONE') return { settlement: 'NONE', ledger: null }
  if (cur === 'HELD' || cur === 'REVIEW') return { settlement: kind === 'COMMISSION_CHARGE' ? 'CHARGED' : 'RELEASED', ledger: kind }
  // Already settled: the ledger's settle-once rule would refuse a second entry anyway.
  return { settlement: cur, ledger: null }
}

function inReview(o: OrderFacts): boolean {
  return o.settlement === 'REVIEW' || (o.settlement === 'NONE' && !!o.reviewReason)
}

/**
 * What an action does to an order. `same: true` when the order already is where the action leads
 * (a repeat, not an error). `fault` is kept for a return. A settlement of NONE stays NONE through
 * every row and its ledger is always null.
 */
export function transition(o: OrderFacts, action: Action, actor: Actor, reason?: string, fault?: string): Transition {
  const s = o.stage
  const base = {
    ok: true as const, stage: s, settlement: o.settlement, ledger: null as Ledger | null, restock: false, unstock: false,
    count: null as 'record' | 'release' | null, cancelledBy: null as string | null, reviewReason: undefined as string | null | undefined,
  }
  const may = (who: Actor[]) => who.includes(actor)
  const validReason = typeof reason === 'string' && (SELLER_REASONS as readonly string[]).includes(reason)
  const theFault = typeof fault === 'string' && (FAULTS as readonly string[]).includes(fault) ? fault : undefined
  const cancel = (by: string, raw: string): Transition => ({
    ...base, stage: 'CANCELLED', ...settle(o.settlement, 'HOLD_RELEASE'), restock: true,
    count: s === 'ACCEPTED' || s === 'PACKED' ? 'release' : null, cancelledBy: by, raw,
  })
  const deliver = (raw: string, clearReview = false): Transition => ({
    ...base, stage: 'DELIVERED', ...settle(o.settlement, 'COMMISSION_CHARGE'), raw, ...(clearReview ? { reviewReason: null } : {}),
  })
  const giveBack = (raw: string, clearReview = false): Transition => ({
    ...base, stage: 'RETURNED', ...settle(o.settlement, 'HOLD_RELEASE'), restock: true, raw,
    ...(theFault ? { fault: theFault } : {}), ...(clearReview ? { reviewReason: null } : {}),
  })

  switch (action) {
    case 'accept':
      if (!may(SELLER)) return refuse(NOT_YOURS)
      if (s === 'ACCEPTED') return same()
      if (s !== 'NEW') return refuse('Only a new order can be accepted.')
      return { ...base, stage: 'ACCEPTED', count: 'record', raw: 'accepted_by_seller' }

    case 'reject':
      if (!may(SELLER)) return refuse(NOT_YOURS)
      if (s === 'CANCELLED') return same()
      if (s !== 'NEW') return refuse('Only a new order can be rejected. Cancel it instead.')
      if (!validReason) return refuse(REASON_TEXT)
      return cancel('SELLER', 'cancelled_by_seller')

    case 'seller-cancel':
      if (!may(SELLER)) return refuse(NOT_YOURS)
      if (s === 'CANCELLED') return same()
      if (s === 'HANDED_OVER') return refuse(WITH_COURIER)
      if (s !== 'ACCEPTED' && s !== 'PACKED') return refuse(s === 'NEW' ? 'Reject a new order instead.' : ENDED_TEXT)
      if (!validReason) return refuse(REASON_TEXT)
      return cancel('SELLER', 'cancelled_by_seller')

    case 'customer-cancel':
      if (actor !== 'customer') return refuse(NOT_YOURS)
      if (s === 'CANCELLED') return same()
      if (s === 'HANDED_OVER') return refuse(WITH_COURIER)
      if (s === 'PACKED' && !o.late) return refuse(PACKED_NO_CANCEL)
      if (!customerMayCancel(s, o.late)) return refuse(ENDED_TEXT)
      return cancel('CUSTOMER', 'cancelled_by_customer')

    case 'pack':
      if (!may(FULFIL)) return refuse(NOT_YOURS)
      if (s === 'PACKED') return same()
      if (s !== 'ACCEPTED') return refuse('Only an accepted order can be packed.')
      return { ...base, stage: 'PACKED', raw: 'packed' }

    case 'hand-over':
      if (!may(FULFIL)) return refuse(NOT_YOURS)
      if (s === 'HANDED_OVER') return same()
      if (s !== 'PACKED') return refuse('Pack the order before handing it over.')
      if (!o.hasShipment) return refuse('Enter the tracking number before handing the order over.')
      // A booked courier's parcel is handed over by the courier's own answer, never by the seller.
      if (o.evidence !== 'MANUAL') return refuse('This parcel is marked handed over when the courier picks it up.')
      return { ...base, stage: 'HANDED_OVER', raw: 'handed_to_courier' }

    case 'mark-delivered':
      if (!may(SELLER)) return refuse(NOT_YOURS)
      if (s === 'DELIVERED') return same()
      if (s !== 'HANDED_OVER' || o.evidence !== 'MANUAL') return refuse('Only a hand-entered parcel with the courier can be marked delivered.')
      return deliver('delivered')

    case 'report-returned':
      if (!may(SELLER)) return refuse(NOT_YOURS)
      if (s === 'RETURNED') return same()
      if (s !== 'HANDED_OVER' || o.evidence !== 'MANUAL') return refuse('Only a hand-entered parcel with the courier can be reported returned.')
      return {
        ...base, stage: 'RETURNED', settlement: o.settlement === 'NONE' ? 'NONE' : 'REVIEW', restock: true,
        reviewReason: 'RETURN_CLAIM', raw: 'returned_to_seller', ...(theFault ? { fault: theFault } : {}),
      }

    case 'courier-pickup':
      if (actor !== 'courier') return refuse(NOT_YOURS)
      if (o.evidence !== 'COURIER') return refuse('No courier booking for this order.')
      if (s === 'HANDED_OVER') return same()
      if (s !== 'ACCEPTED' && s !== 'PACKED') return refuse('This order is not waiting for a pickup.')
      return { ...base, stage: 'HANDED_OVER', raw: 'handed_to_courier' }

    case 'courier-delivered':
      if (actor !== 'courier') return refuse(NOT_YOURS)
      if (o.evidence !== 'COURIER') return refuse('No courier booking for this order.')
      if (s === 'DELIVERED') return same()
      if (!OPEN_AFTER_ACCEPT.includes(s)) return refuse('This order is not with the courier.')
      return deliver('delivered')

    case 'courier-returned':
      if (actor !== 'courier') return refuse(NOT_YOURS)
      if (o.evidence !== 'COURIER') return refuse('No courier booking for this order.')
      if (s === 'RETURNED') return same()
      if (!OPEN_AFTER_ACCEPT.includes(s)) return refuse('This order is not with the courier.')
      return giveBack('returned_to_seller')

    case 'accept-timeout':
      if (actor !== 'system') return refuse(NOT_YOURS)
      if (s === 'CANCELLED') return same()
      if (s !== 'NEW') return refuse('Only a new order times out.')
      return cancel('SYSTEM', 'cancelled_no_response')

    case 'handover-timeout':
      if (actor !== 'system') return refuse(NOT_YOURS)
      if (s === 'CANCELLED') return same()
      if (s !== 'ACCEPTED' && s !== 'PACKED') return refuse('Only an order waiting to be handed over times out.')
      return cancel('SYSTEM', 'cancelled_late')

    case 'manual-close':
      if (actor !== 'system') return refuse(NOT_YOURS)
      if (s === 'DELIVERED') return same()
      if (s !== 'HANDED_OVER' || o.evidence !== 'MANUAL') return refuse('Only a hand-entered parcel closes by the clock.')
      return deliver('delivered')

    case 'courier-silent':
    case 'report-lost':
      if (action === 'courier-silent' ? actor !== 'system' : !may(SELLER)) return refuse(NOT_YOURS)
      if (s !== 'HANDED_OVER' || o.evidence !== 'COURIER') return refuse('Only a booked parcel with the courier can be reported.')
      if (o.reviewReason === 'COURIER_SILENT') return same()
      if (!(o.settlement === 'HELD' || (o.settlement === 'NONE' && !o.reviewReason))) return refuse('This order is already waiting for a decision.')
      return {
        ...base, settlement: o.settlement === 'NONE' ? 'NONE' : 'REVIEW', reviewReason: 'COURIER_SILENT',
        raw: action === 'courier-silent' ? 'courier_silent' : 'reported_lost',
      }

    case 'flag-late-delivered':
      if (actor !== 'courier') return refuse(NOT_YOURS)
      if (o.evidence !== 'COURIER') return refuse('No courier booking for this order.')
      if (s === 'DELIVERED' || o.reviewReason === 'LATE_DELIVERED') return same()
      if (s !== 'RETURNED' && s !== 'CANCELLED') return refuse('This order has not ended.')
      return { ...base, reviewReason: 'LATE_DELIVERED', raw: 'late_delivered_reported' }

    case 'admin-cancel':
      if (actor !== 'admin') return refuse(NOT_YOURS)
      if (s === 'CANCELLED') return same()
      if (s === 'HANDED_OVER') return refuse(WITH_COURIER)
      if (s !== 'NEW' && s !== 'ACCEPTED' && s !== 'PACKED') return refuse(ENDED_TEXT)
      return cancel('ADMIN', 'cancelled_by_admin')

    case 'admin-delivered':
      if (actor !== 'admin') return refuse(NOT_YOURS)
      if (s === 'DELIVERED') return same()
      if (!OPEN_AFTER_ACCEPT.includes(s)) return refuse('Only an accepted order can be set delivered.')
      return deliver('delivered', true)

    case 'admin-returned':
      if (actor !== 'admin') return refuse(NOT_YOURS)
      if (s === 'RETURNED') return same()
      if (!OPEN_AFTER_ACCEPT.includes(s)) return refuse('Only an accepted order can be set returned.')
      return giveBack('returned_to_seller', true)

    case 'admin-lost':
      if (actor !== 'admin') return refuse(NOT_YOURS)
      if (s === 'RETURNED') return same()
      if (s !== 'HANDED_OVER' || o.reviewReason !== 'COURIER_SILENT') return refuse('Only a parcel stuck with the courier can be decided lost.')
      return {
        ...base, stage: 'RETURNED', ...settle(o.settlement, 'HOLD_RELEASE'), restock: false, fault: 'COURIER',
        reviewReason: null, raw: 'lost_by_courier',
      }

    case 'admin-release':
    case 'admin-charge': {
      if (actor !== 'admin') return refuse(NOT_YOURS)
      const charge = action === 'admin-charge'
      if (inReview(o) && ENDED.includes(s)) {
        return { ...base, ...settle(o.settlement, charge ? 'COMMISSION_CHARGE' : 'HOLD_RELEASE'), reviewReason: null, raw: charge ? 'admin_charged' : 'admin_released' }
      }
      const done = charge ? ['CHARGED', 'NONE'] : ['RELEASED', 'NONE']
      if (done.includes(o.settlement) && !o.reviewReason) return same()
      if (inReview(o)) return refuse('Decide the parcel first: delivered, returned or lost.')
      return refuse('This order is not waiting for a decision.')
    }

    case 'admin-late-delivered':
      if (actor !== 'admin') return refuse(NOT_YOURS)
      if (s === 'DELIVERED') return same()
      if ((s !== 'RETURNED' && s !== 'CANCELLED') || o.reviewReason !== 'LATE_DELIVERED') return refuse('Only an order flagged as delivered late can be confirmed.')
      // The one move backwards: the hold stays as settled, and the frozen commission is its own late charge.
      return {
        ...base, stage: 'DELIVERED', ledger: o.settlement === 'NONE' ? null : 'LATE_CHARGE', unstock: true,
        reviewReason: null, raw: 'delivered',
      }
  }
  return refuse(NOT_YOURS)
}

type WorkingTime = {
  addWorkingHours(from: Date, hours: number, holidays: string[]): Date
  addWorkingDays(from: Date, days: number, holidays: string[]): Date
  workingHoursBetween(a: Date, b: Date, holidays: string[]): number
}

/** The accept deadline: the accept window in working hours. */
export function acceptBy(placedAt: Date, s: { acceptHours: number; holidays: string[] }, wt: WorkingTime): Date {
  return wt.addWorkingHours(placedAt, s.acceptHours, s.holidays)
}

/** The hand-over deadline: the hand-over days in working days. */
export function handOverBy(acceptedAt: Date, s: { handoverDays: number; holidays: string[] }, wt: WorkingTime): Date {
  return wt.addWorkingDays(acceptedAt, s.handoverDays, s.holidays)
}

const DAY_MS = 86_400_000

/**
 * The hand-over timeout: twice the hand-over days the order was given at acceptance. Those days
 * are read back from the stored deadline (the fewest working days from acceptance that reach it),
 * so a later change to the setting moves neither the late flag nor the cancel. An order with no
 * stored deadline uses the current setting.
 */
export function cancelBy(acceptedAt: Date, storedBy: Date | null, s: { handoverDays: number; holidays: string[] }, wt: WorkingTime): Date {
  if (!storedBy) return wt.addWorkingDays(acceptedAt, 2 * s.handoverDays, s.holidays)
  let days = 1
  while (days < 60 && wt.addWorkingDays(acceptedAt, days, s.holidays).getTime() < storedBy.getTime()) days++
  return wt.addWorkingDays(storedBy, days, s.holidays)
}

/**
 * What the clock says should happen to an order now, or null. The accept window and the hand-over
 * days are working time; the close days and the silent days are calendar days.
 */
export function due(
  o: { stage: Stage; settlement: string; reviewReason: string | null; acceptBy: Date; remindedAt: Date | null; placedAt: Date; acceptedAt: Date | null; handOverBy: Date | null; handedOverAt: Date | null; lastCourierEventAt: Date | null; evidence: string | null; late: boolean },
  now: Date,
  s: { acceptHours: number; handoverDays: number; manualCloseDays: number; courierSilentDays: number; holidays: string[] },
  wt: WorkingTime,
): 'accept-timeout' | 'remind' | 'late' | 'handover-timeout' | 'manual-close' | 'courier-silent' | null {
  const t = now.getTime()
  if (o.stage === 'NEW') {
    if (t >= o.acceptBy.getTime()) return 'accept-timeout'
    if (!o.remindedAt && wt.workingHoursBetween(now, o.acceptBy, s.holidays) <= s.acceptHours / 4) return 'remind'
    return null
  }
  if (o.stage === 'ACCEPTED' || o.stage === 'PACKED') {
    if (!o.acceptedAt) return null
    const by = o.handOverBy ?? handOverBy(o.acceptedAt, s, wt)
    if (t >= cancelBy(o.acceptedAt, o.handOverBy, s, wt).getTime()) return 'handover-timeout'
    if (!o.late && t >= by.getTime()) return 'late'
    return null
  }
  if (o.stage === 'HANDED_OVER') {
    if (o.evidence === 'MANUAL') {
      if (o.handedOverAt && t - o.handedOverAt.getTime() >= s.manualCloseDays * DAY_MS) return 'manual-close'
      return null
    }
    if (o.evidence === 'COURIER' && (o.settlement === 'HELD' || (o.settlement === 'NONE' && !o.reviewReason))) {
      const last = o.lastCourierEventAt ?? o.handedOverAt
      if (last && t - last.getTime() >= s.courierSilentDays * DAY_MS) return 'courier-silent'
    }
  }
  return null
}

/** While new or accepted, and once late at any stage before hand-over. */
export function customerMayCancel(stage: Stage, late: boolean): boolean {
  return stage === 'NEW' || stage === 'ACCEPTED' || (stage === 'PACKED' && late)
}

/** The stage in the customer's words. */
export function customerStage(stage: Stage, o?: { cancelledBy?: string | null; reviewReason?: string | null; attemptFailed?: boolean }): string {
  switch (stage) {
    case 'NEW': return 'Waiting for the seller to accept'
    case 'ACCEPTED': return 'Accepted'
    case 'PACKED': return 'Packed'
    case 'HANDED_OVER':
      if (o?.reviewReason === 'COURIER_SILENT') return 'Delayed with the courier'
      if (o?.attemptFailed) return 'Delivery attempt failed, the courier will try again'
      return 'With the courier'
    case 'DELIVERED': return 'Delivered'
    case 'RETURNED': return 'Returned to the seller'
    case 'CANCELLED': return 'Cancelled'
  }
}

const CANCELLING: Action[] = ['reject', 'seller-cancel', 'customer-cancel', 'accept-timeout', 'handover-timeout', 'admin-cancel']

/** True for every cancelling action on an order with a live courier booking: the courier is asked first. */
export function needsCourierCancel(o: { stage: Stage; hasLiveCourierShipment: boolean }, action: Action): boolean {
  return o.hasLiveCourierShipment && CANCELLING.includes(action)
}

/**
 * The only wording a vendor order's timeline row may carry: anyone with the order code reads it.
 * Notes go to the private columns (cancel_note, admin_note, a courier's comment).
 */
export const TIMELINE_TEXT: Record<string, string> = {
  placed: 'Order placed.',
  accepted_by_seller: 'The seller accepted the order.',
  packed: 'The seller packed the order.',
  shipment_entered: 'The seller added the tracking number.',
  handed_to_courier: 'The order is with the courier.',
  delivered: 'Delivered.',
  returned_to_seller: 'The order was returned to the seller.',
  cancelled_by_seller: 'The seller cancelled the order.',
  cancelled_by_customer: 'The order was cancelled by the customer.',
  cancelled_no_response: 'Cancelled: the seller did not accept it in time.',
  cancelled_late: 'Cancelled: the seller did not send it in time.',
  cancelled_by_admin: 'Cancelled by Bala Pasa.',
  courier_silent: 'Delayed with the courier.',
  reported_lost: 'Delayed with the courier.',
  lost_by_courier: 'The parcel was lost by the courier.',
  late_delivered_reported: 'The courier reported a delivery after the order ended.',
  admin_released: 'Reviewed by Bala Pasa.',
  admin_charged: 'Reviewed by Bala Pasa.',
  address_changed: 'The delivery address was changed.',
  ledger_refused: 'Waiting for a check by Bala Pasa.',
}

const MASK_AFTER_MS = 30 * DAY_MS

/** The customer's phone and address, masked once the order has been closed for 30 days. */
export function contactFor<T extends { name: string; phone: string; address: string }>(o: T & { closedAt: Date | null }, now: Date): T {
  const { closedAt, ...rest } = o
  const contact = rest as unknown as T
  if (!closedAt || now.getTime() - closedAt.getTime() <= MASK_AFTER_MS) return contact
  const digits = o.phone.replace(/\D/g, '')
  return { ...contact, phone: `******${digits.slice(-2)}`, address: 'Hidden 30 days after the order ended' }
}

/** The day counter's key: the account, else the phone's last ten digits (as settleOrderCount builds it). */
export function buyerKeyOf(userId: string | null, phone: string | null): string | null {
  if (userId) return userId
  const digits = (phone ?? '').replace(/\D/g, '')
  if (!digits) return null
  return `phone:${digits.slice(-10)}`
}

/**
 * A hand-entered shipment: a courier from the admin's list or OTHER (then the seller names it, 2 to
 * 40 characters, never shown to a customer), and a tracking number of 4 to 40 letters, digits and
 * dashes. There is no link field: a customer's link is built from the admin's pattern only.
 */
export function checkShipment(
  input: { carrier?: unknown; carrierName?: unknown; trackingId?: unknown },
  couriers: { key: string }[],
): { carrierKey: string; carrierName: string | null; trackingId: string } | { error: string } {
  const carrier = typeof input.carrier === 'string' ? input.carrier.trim() : ''
  if (carrier !== 'OTHER' && !couriers.some(c => c.key === carrier)) return { error: 'Choose the courier from the list.' }
  let carrierName: string | null = null
  if (carrier === 'OTHER') {
    carrierName = typeof input.carrierName === 'string' ? input.carrierName.trim().replace(/\s+/g, ' ') : ''
    if (carrierName.length < 2 || carrierName.length > 40) return { error: "Enter the courier's name, 2 to 40 characters." }
  }
  const trackingId = typeof input.trackingId === 'string' ? input.trackingId.trim() : ''
  if (!/^[A-Za-z0-9-]{4,40}$/.test(trackingId)) return { error: 'Enter the tracking number: 4 to 40 letters, digits or dashes.' }
  return { carrierKey: carrier, carrierName, trackingId }
}
