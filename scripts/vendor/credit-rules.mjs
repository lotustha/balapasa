/**
 * The rules of a vendor's prepaid credit, pure. Amounts are integer paisa.
 *
 * One account per vendor holds a balance and a held amount; available credit is balance minus held.
 * Every movement is an entry of one kind, and RULES says what each kind does to the two figures and
 * which guard it must pass. refusal() reads RULES in JavaScript; credit-sql.mjs builds its guarded
 * UPDATE from the same table, so the two cannot disagree about what a kind is allowed to do.
 */

export const MAX_BALANCE_PAISA = 1_000_000_000

// balance / held: the sign each figure moves by, for an amount a > 0 (ADJUSTMENT: a of either sign).
// guard: cap         the balance may not rise above MAX_BALANCE_PAISA
//        floor       what is left available must stay at or above the floor (a sponsored charge is handed the warn level)
//        held        the held amount must cover the amount
//        keeps-held  the balance may not fall under what is held; the floor does not apply
//        adjust      cap and keeps-held at once, so one guard serves both signs
export const RULES = Object.freeze({
  TOPUP: { balance: 1, held: 0, guard: 'cap' },
  REFUND: { balance: 1, held: 0, guard: 'cap' },
  SPONSORED_REFUND: { balance: 1, held: 0, guard: 'cap' },
  COMMISSION_HOLD: { balance: 0, held: 1, guard: 'floor' },
  SPONSORED_CHARGE: { balance: -1, held: 0, guard: 'floor' },
  COMMISSION_CHARGE: { balance: -1, held: -1, guard: 'held' },
  HOLD_RELEASE: { balance: 0, held: -1, guard: 'held' },
  WITHDRAWAL: { balance: -1, held: 0, guard: 'keeps-held' },
  LATE_CHARGE: { balance: -1, held: 0, guard: 'keeps-held' },
  ADJUSTMENT: { balance: 1, held: 0, guard: 'adjust' },
})
export const KINDS = Object.freeze(Object.keys(RULES))

// The guard of each kind as a WHERE fragment over the locked row. {amount} and {floor} are filled in
// by credit-sql.mjs with bound parameters. Each line is the negation of the matching branch of refusal().
export const GUARD_FRAGMENTS = Object.freeze({
  cap: `balance_paisa + {amount} <= ${MAX_BALANCE_PAISA}`,
  floor: 'balance_paisa - held_paisa - {amount} >= {floor}',
  held: 'held_paisa >= {amount}',
  'keeps-held': 'balance_paisa - {amount} >= held_paisa',
  adjust: `balance_paisa + {amount} <= ${MAX_BALANCE_PAISA} AND balance_paisa + {amount} >= held_paisa`,
})

// The kinds that settle one order's hold: each needs that order's hold, and only one of them is ever written.
export const SETTLE_KINDS = Object.freeze(['COMMISSION_CHARGE', 'HOLD_RELEASE'])
const ORDER_KINDS = new Set(['COMMISSION_HOLD', ...SETTLE_KINDS])
const ENDED_STAGES = new Set(['DELIVERED', 'RETURNED', 'CANCELLED'])

/** Rupees to paisa, rounded at once. Throws on anything but a finite number. */
export function toPaisa(rupees) {
  if (typeof rupees !== 'number' || !Number.isFinite(rupees)) throw new Error(`not an amount: ${rupees}`)
  return Math.round(rupees * 100)
}

/** 'Rs 1,234.50'; whole rupees print without decimals. Indian digit grouping, like the rest of the site. */
export function formatRs(paisa) {
  const sign = paisa < 0 ? '-' : ''
  const abs = Math.abs(paisa)
  const rupees = Math.floor(abs / 100).toLocaleString('en-IN')
  const rest = abs % 100
  return `${sign}Rs ${rupees}${rest === 0 ? '' : '.' + String(rest).padStart(2, '0')}`
}

function checkAmount(kind, amountPaisa) {
  const rule = RULES[kind]
  if (!rule) throw new Error(`unknown credit entry kind: ${kind}`)
  if (!Number.isSafeInteger(amountPaisa)) throw new Error(`a credit amount must be whole paisa: ${amountPaisa}`)
  // A movement of 0 paisa is not a movement: the caller writes no entry instead.
  if (amountPaisa === 0) throw new Error(`a ${kind} of 0 paisa is not a movement`)
  if (amountPaisa < 0 && kind !== 'ADJUSTMENT') throw new Error(`a ${kind} must be above 0: ${amountPaisa}`)
  return rule
}

/** The signed changes a movement makes: { balance, held }. */
export function effect(kind, amountPaisa) {
  const rule = checkAmount(kind, amountPaisa)
  const a = kind === 'ADJUSTMENT' ? amountPaisa : Math.abs(amountPaisa)
  return { balance: rule.balance * a + 0, held: rule.held * a + 0 }
}

/** Why this movement may not happen to this account, or null. */
export function refusal(kind, account, amountPaisa, floorPaisa = 0) {
  const rule = checkAmount(kind, amountPaisa)
  const b = account.balancePaisa
  const h = account.heldPaisa
  const a = amountPaisa
  switch (rule.guard) {
    case 'cap': return b + a <= MAX_BALANCE_PAISA ? null : 'over-cap'
    case 'floor': return b - h - a >= floorPaisa ? null : 'insufficient'
    case 'held': return h >= a ? null : 'not-held'
    case 'keeps-held': return b - a >= h ? null : 'insufficient'
    case 'adjust':
      if (b + a > MAX_BALANCE_PAISA) return 'over-cap'
      return b + a >= h ? null : 'insufficient'
  }
  throw new Error(`no guard for ${kind}`)
}

/** The account after the movement, or the reason it is refused. */
export function apply(account, kind, amountPaisa, floorPaisa = 0) {
  const reason = refusal(kind, account, amountPaisa, floorPaisa)
  if (reason) return { ok: false, reason }
  const e = effect(kind, amountPaisa)
  return { ok: true, balancePaisa: account.balancePaisa + e.balance, heldPaisa: account.heldPaisa + e.held }
}

/**
 * Settle once. kindsForRef: the kinds already written for this (refType, refId). A charge or a
 * release needs the order's hold, and neither a charge nor a release written for it yet.
 */
export function settleRefusal(kindsForRef, kind) {
  if (!SETTLE_KINDS.includes(kind)) return kindsForRef.includes(kind) ? 'duplicate' : null
  if (!kindsForRef.includes('COMMISSION_HOLD')) return 'not-held'
  if (SETTLE_KINDS.some(k => kindsForRef.includes(k))) return 'duplicate'
  return null
}

const bySeq = (x, y) => {
  const a = BigInt(x.seq), b = BigInt(y.seq)
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * An account against its own entries. Entries are walked in seq order (never createdAt: two holds of
 * one checkout share a createdAt, and a correct ledger written under concurrency would fail that walk).
 */
export function reconcile(account, entries) {
  const problems = []
  const sorted = [...entries].sort(bySeq)
  let balance = 0, held = 0
  for (const e of sorted) {
    const at = `seq ${e.seq}`
    let shape = null
    try {
      shape = effect(e.kind, e.kind === 'ADJUSTMENT' ? e.amountPaisa : Math.abs(e.amountPaisa || e.heldDeltaPaisa))
    } catch (err) { problems.push(`${at}: ${err.message}`) }
    if (shape && (shape.balance !== e.amountPaisa || shape.held !== e.heldDeltaPaisa)) {
      problems.push(`${at}: a ${e.kind} that changes the balance by ${e.amountPaisa} and held by ${e.heldDeltaPaisa}`)
    }
    balance += e.amountPaisa
    held += e.heldDeltaPaisa
    if (e.balanceAfterPaisa !== balance) problems.push(`${at}: balance after ${e.balanceAfterPaisa}, the entries before it give ${balance}`)
    if (e.heldAfterPaisa !== held) problems.push(`${at}: held after ${e.heldAfterPaisa}, the entries before it give ${held}`)
    if (balance < 0 || held < 0) problems.push(`${at}: a negative figure (balance ${balance}, held ${held})`)
    if (held > balance) problems.push(`${at}: held ${held} above the balance ${balance}`)
  }
  if (account.balancePaisa !== balance) problems.push(`balance ${account.balancePaisa} is not the sum of its entries, ${balance}`)
  if (account.heldPaisa !== held) problems.push(`held ${account.heldPaisa} is not the sum of its entries, ${held}`)
  if (account.balancePaisa < 0 || account.heldPaisa < 0) problems.push('the account holds a negative figure')
  if (account.heldPaisa > account.balancePaisa) problems.push(`the account's held ${account.heldPaisa} is above its balance ${account.balancePaisa}`)
  const last = sorted[sorted.length - 1]
  if (last && (last.balanceAfterPaisa !== account.balancePaisa || last.heldAfterPaisa !== account.heldPaisa)) {
    problems.push(`the last entry (seq ${last.seq}) does not agree with the account`)
  }
  return { ok: problems.length === 0, problems }
}

/**
 * The ledger against the vendor's orders. vendorOrders: [{ orderId, orderCode, stage, settlement,
 * commissionPaisa }]. Order entries refer to the order by its id (refType 'ORDER').
 */
export function reconcileOrders(account, entries, vendorOrders) {
  const problems = []
  const byOrder = new Map()
  for (const e of entries) {
    if (!ORDER_KINDS.has(e.kind)) continue
    if (!byOrder.has(e.refId)) byOrder.set(e.refId, [])
    byOrder.get(e.refId).push(e)
  }
  const open = vendorOrders.filter(o => o.settlement === 'HELD' || o.settlement === 'REVIEW')
    .reduce((sum, o) => sum + o.commissionPaisa, 0)
  if (account.heldPaisa !== open) problems.push(`held ${account.heldPaisa} does not equal the commissions of open orders, ${open}`)

  const known = new Set()
  for (const o of vendorOrders) {
    known.add(o.orderId)
    const name = o.orderCode || o.orderId
    const mine = byOrder.get(o.orderId) ?? []
    const holds = mine.filter(e => e.kind === 'COMMISSION_HOLD')
    const charges = mine.filter(e => e.kind === 'COMMISSION_CHARGE')
    const releases = mine.filter(e => e.kind === 'HOLD_RELEASE')
    if (ENDED_STAGES.has(o.stage) && o.settlement === 'HELD') problems.push(`${name}: ${o.stage} but its commission is still HELD`)
    if (o.settlement === 'NONE') {
      if (mine.length) problems.push(`${name}: settlement NONE but ${mine.length} ledger ${mine.length === 1 ? 'entry' : 'entries'}`)
      continue
    }
    if (holds.length !== 1) { problems.push(`${name}: ${o.settlement} with ${holds.length} commission holds`); continue }
    const holdPaisa = holds[0].heldDeltaPaisa
    if (holdPaisa !== o.commissionPaisa) problems.push(`${name}: hold of ${holdPaisa} for a commission of ${o.commissionPaisa}`)
    const settled = (list, what) => {
      if (list.length !== 1) problems.push(`${name}: ${o.settlement} with ${list.length} ${what}s`)
      else if (-list[0].heldDeltaPaisa !== holdPaisa) problems.push(`${name}: ${what} of ${-list[0].heldDeltaPaisa} for a hold of ${holdPaisa}`)
    }
    if (o.settlement === 'CHARGED') {
      if (charges.length === 0) problems.push(`${name}: CHARGED but no commission charge`)
      else settled(charges, 'commission charge')
      if (releases.length) problems.push(`${name}: CHARGED and also released`)
    } else if (o.settlement === 'RELEASED') {
      if (releases.length === 0) problems.push(`${name}: RELEASED but no hold release`)
      else settled(releases, 'hold release')
      if (charges.length) problems.push(`${name}: RELEASED and also charged`)
    } else if (charges.length || releases.length) {
      problems.push(`${name}: ${o.settlement} but already settled in the ledger`)
    }
  }
  for (const [refId, list] of byOrder) {
    if (!known.has(refId)) problems.push(`${list.map(e => e.kind).join(', ')} entry for ${refId} points at no order`)
  }
  return { ok: problems.length === 0, problems }
}

/** 'stopped' when available credit is at or under the floor, 'low' under the warn level, else 'ok'. */
export function level(account, { floorPaisa, warnPaisa }) {
  const available = account.balancePaisa - account.heldPaisa
  if (available <= floorPaisa) return 'stopped'
  if (available < warnPaisa) return 'low'
  return 'ok'
}

/** Whether a movement closed the vendor's shops (fell to the floor) or reopened them. */
export function crossing(before, after, floorPaisa) {
  const was = level(before, { floorPaisa, warnPaisa: floorPaisa }) === 'stopped'
  const is = level(after, { floorPaisa, warnPaisa: floorPaisa }) === 'stopped'
  if (!was && is) return 'closed'
  if (was && !is) return 'reopened'
  return null
}
