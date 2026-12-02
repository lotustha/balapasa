/**
 * The credit ledger's statements. db is anything with query(sql, params) → { rows }: a pg client
 * inside BEGIN/COMMIT in scripts, txDb(tx) inside a Prisma transaction in routes. Same code both ways.
 *
 * moveCredit is the only writer of vendor_credit_accounts and of vendor_credit_entries. It must run
 * inside the caller's transaction, and it never catches a database error: a unique or check
 * violation aborts the caller's transaction. It answers a refusal instead of throwing, so every
 * caller decides: 'duplicate' is success (already done); any other refusal makes the caller throw.
 */
import { randomUUID } from 'node:crypto'
import {
  KINDS, RULES, GUARD_FRAGMENTS, SETTLE_KINDS, effect, refusal, settleRefusal, crossing,
  reconcile, reconcileOrders,
} from './credit-rules.mjs'

/** The guarded UPDATE's WHERE fragment per kind, from the same table refusal() reads. */
export const GUARD_SQL = Object.freeze(Object.fromEntries(KINDS.map(kind => [kind, GUARD_FRAGMENTS[RULES[kind].guard]])))

const num = v => (v === null || v === undefined ? v : Number(v))
const accountRow = r => ({ balancePaisa: num(r.balance_paisa), heldPaisa: num(r.held_paisa) })

/** Gives a seller its account row when it has none. The platform vendor never has one. */
export async function ensureAccount(db, vendorId) {
  await db.query(
    `INSERT INTO vendor_credit_accounts (vendor_id) SELECT id FROM vendors WHERE id = $1 AND NOT is_platform
     ON CONFLICT DO NOTHING`, [vendorId])
}

async function lockAccount(db, vendorId) {
  const { rows } = await db.query(
    'SELECT balance_paisa, held_paisa FROM vendor_credit_accounts WHERE vendor_id = $1 FOR UPDATE', [vendorId])
  return rows.length ? accountRow(rows[0]) : null
}

/**
 * One movement. In order, inside the caller's transaction: lock the account row; look up what is
 * already written for (refType, refId); the guarded UPDATE ... RETURNING; the INSERT with the
 * returned figures. For a charge or a release the amount moved is the order's hold entry's own
 * amount, and amountPaisa is only checked to be a movement.
 */
export async function moveCredit(db, { vendorId, shopId = null, kind, amountPaisa, floorPaisa = 0, refType, refId, actorId = null, note = null }) {
  effect(kind, amountPaisa) // throws on an unknown kind or an amount that is not a movement
  if (!vendorId || !refType || !refId) throw new Error('moveCredit needs vendorId, refType and refId')
  if (kind === 'TOPUP') await ensureAccount(db, vendorId)

  const before = await lockAccount(db, vendorId)
  if (!before) return { ok: false, reason: 'no-account' }

  const { rows: existing } = await db.query(
    'SELECT kind, held_delta_paisa, vendor_id FROM vendor_credit_entries WHERE ref_type = $1 AND ref_id = $2', [refType, refId])
  let amount = amountPaisa
  if (SETTLE_KINDS.includes(kind)) {
    // Only this vendor's hold counts: another vendor's entry for the same reference is not this order's hold.
    const own = existing.filter(r => r.vendor_id === vendorId)
    const why = settleRefusal(own.map(r => r.kind), kind)
    if (why) return { ok: false, reason: why }
    amount = num(own.find(r => r.kind === 'COMMISSION_HOLD').held_delta_paisa)
  } else if (existing.some(r => r.kind === kind)) {
    return { ok: false, reason: 'duplicate' }
  }

  const change = effect(kind, amount)
  const params = [vendorId, change.balance, change.held, amount]
  let guard = GUARD_SQL[kind].replaceAll('{amount}', '$4::bigint')
  if (guard.includes('{floor}')) { params.push(floorPaisa); guard = guard.replaceAll('{floor}', `$${params.length}::bigint`) }
  const { rows: updated } = await db.query(
    `UPDATE vendor_credit_accounts
        SET balance_paisa = balance_paisa + $2::int, held_paisa = held_paisa + $3::int, updated_at = now()
      WHERE vendor_id = $1 AND ${guard}
      RETURNING balance_paisa, held_paisa`, params)
  if (!updated.length) return { ok: false, reason: refusal(kind, before, amount, floorPaisa) ?? 'insufficient' }
  const after = accountRow(updated[0])

  // created_at is UTC wall-clock, as Prisma writes and reads every naive timestamp, whatever the
  // database server's time zone (the column default, now(), would follow the server's).
  const { rows: [entry] } = await db.query(
    `INSERT INTO vendor_credit_entries
       (id, vendor_id, shop_id, kind, amount_paisa, held_delta_paisa, balance_after_paisa, held_after_paisa, ref_type, ref_id, actor_id, note, created_at)
     VALUES ($1, $2, $3, $4, $5::int, $6::int, $7::int, $8::int, $9, $10, $11, $12, now() AT TIME ZONE 'UTC')
     RETURNING id`,
    [randomUUID(), vendorId, shopId, kind, change.balance, change.held, after.balancePaisa, after.heldPaisa, refType, refId, actorId, note])
  return { ok: true, entryId: entry.id, ...after, crossed: crossing(before, after, floorPaisa) }
}

/** For an order whose commission is 0: locks the account and says whether the shop is open. */
export async function assertOpen(db, vendorId, floorPaisa) {
  const account = await lockAccount(db, vendorId)
  if (!account) return { ok: false, reason: 'no-account' }
  if (account.balancePaisa - account.heldPaisa <= floorPaisa) return { ok: false, reason: 'insufficient' }
  return { ok: true }
}

export async function readAccount(db, vendorId) {
  const { rows } = await db.query(
    'SELECT balance_paisa, held_paisa, low_warned_at FROM vendor_credit_accounts WHERE vendor_id = $1', [vendorId])
  if (!rows.length) return null
  return { ...accountRow(rows[0]), lowWarnedAt: rows[0].low_warned_at ?? null }
}

const parsed = v => (typeof v === 'string' ? JSON.parse(v) : v ?? [])

/**
 * Every account against its entries and its orders. One statement, so one snapshot: a movement
 * committed while it runs cannot make an account and its entries disagree.
 */
export async function reconcileAll(db) {
  const { rows: [r] } = await db.query(`SELECT
    (SELECT coalesce(json_agg(json_build_object('vendorId', vendor_id, 'balancePaisa', balance_paisa, 'heldPaisa', held_paisa)), '[]')
       FROM vendor_credit_accounts) AS accounts,
    (SELECT coalesce(json_agg(json_build_object('vendorId', vendor_id, 'kind', kind, 'amountPaisa', amount_paisa,
              'heldDeltaPaisa', held_delta_paisa, 'balanceAfterPaisa', balance_after_paisa, 'heldAfterPaisa', held_after_paisa,
              'refType', ref_type, 'refId', ref_id, 'seq', seq::text)), '[]')
       FROM vendor_credit_entries) AS entries,
    (SELECT coalesce(json_agg(json_build_object('vendorId', vo.vendor_id, 'orderId', vo.order_id, 'orderCode', o.order_code,
              'stage', vo.stage, 'settlement', vo.settlement, 'commissionPaisa', vo.commission_paisa)), '[]')
       FROM vendor_orders vo LEFT JOIN orders o ON o.id = vo.order_id) AS orders`)
  const accounts = parsed(r.accounts)
  const entries = parsed(r.entries)
  const orders = parsed(r.orders)
  const group = list => {
    const m = new Map()
    for (const x of list) { if (!m.has(x.vendorId)) m.set(x.vendorId, []); m.get(x.vendorId).push(x) }
    return m
  }
  const entriesOf = group(entries)
  const ordersOf = group(orders)
  const vendorIds = new Set([...accounts.map(a => a.vendorId), ...entriesOf.keys(), ...ordersOf.keys()])
  const byId = new Map(accounts.map(a => [a.vendorId, a]))
  return [...vendorIds].sort().map(vendorId => {
    const account = byId.get(vendorId)
    const mine = entriesOf.get(vendorId) ?? []
    const vos = ordersOf.get(vendorId) ?? []
    if (!account) {
      return { vendorId, ok: false, problems: [`no credit account, but ${mine.length} entries and ${vos.length} orders`] }
    }
    const problems = [...reconcile(account, mine).problems, ...reconcileOrders(account, mine, vos).problems]
    return { vendorId, ok: problems.length === 0, problems }
  })
}
