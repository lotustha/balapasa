import 'server-only'
import { revalidatePath } from 'next/cache'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { prismaDb, txDb } from '@/lib/pg-adapter'
import { getReturnWindowDays } from '@/lib/return-eligibility'
import { sendRateChange, sendTopUpDecided, sendWithdrawalDecided } from '@/lib/vendor/emails'
import { ownerRecipients } from '@/lib/vendor/team-rules'
import { getSetting } from '@/lib/appSettings'
import { actOnVendorOrder, cancelOpenOrdersOfVendor } from './actions'
import { parseBps, pendingDecision } from './commission'
import { transition, type Action, type Stage } from './lifecycle'
import { getSellingSettings, invalidateSellingSettings } from './settings'
import {
  SELLING_DEFAULTS, SELLING_KEYS, SELLING_TEXT_KEYS, parseSellingSettings, parseSellingTexts, validateSellingPatch,
} from './selling-settings'
import { byShop, commissionByDay, daysBetween, effectiveAtFor, liabilities, nepalToday, addDays } from './report-rules'
import { ensureAccount as ensureAccountJs, moveCredit as moveCreditJs, reconcileAll as reconcileAllJs } from '../../../scripts/vendor/credit-sql.mjs'
import { MAX_BALANCE_PAISA, formatRs } from '../../../scripts/vendor/credit-rules.mjs'

// The platform admin's side of selling: deciding top-ups and withdrawals, adjusting credit, rates
// and the selling settings with the day each change takes effect, the vendor orders and their
// decisions, suspending, and the reports. Every function is called behind requireRole('ADMIN').
//
// Credit moves only through moveCredit, inside the transaction that flips the request's status:
// any refusal is thrown, so a request is never APPROVED or PAID without its entry. Every decision
// on a request is one conditional statement (WHERE status = 'PENDING'), never a read and a write.

type Db = { query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }
type MoveIn = {
  vendorId: string; shopId?: string | null; kind: string; amountPaisa: number; floorPaisa?: number
  refType: string; refId: string; actorId?: string | null; note?: string | null
}
type MoveOut = { ok: true; crossed: 'closed' | 'reopened' | null; balancePaisa: number; heldPaisa: number } | { ok: false; reason: string }
const moveCredit = moveCreditJs as unknown as (db: Db, m: MoveIn) => Promise<MoveOut>
const ensureAccount = ensureAccountJs as unknown as (db: Db, vendorId: string) => Promise<void>
const reconcileAll = reconcileAllJs as unknown as (db: Db) => Promise<{ vendorId: string; ok: boolean; problems: string[] }[]>
const rs = formatRs as unknown as (paisa: number) => string
const CAP = MAX_BALANCE_PAISA as unknown as number

const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 }
const ALREADY_TOPUP = 'This top-up was already decided.'
const ALREADY = 'This request was already decided.'
const NOT_COVERED = 'The balance no longer covers this. Reject it and ask the vendor to request again.'
const OPEN_STAGES = ['NEW', 'ACCEPTED', 'PACKED', 'HANDED_OVER']
const CANCELLABLE = ['NEW', 'ACCEPTED', 'PACKED']
/** A seller ban for these reasons holds a withdrawal until every order is closed and past its return window. */
const HOLDING_BAN_REASONS = ['fraud', 'customer-harm']
const NOTE_MAX = 1000

class Refusal extends Error {}

const rebuild = () => { try { revalidatePath('/', 'layout') } catch { /* outside a request */ } }
const cleanNote = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, NOTE_MAX) : null)
const pct = (bps: number) => `${Number((bps / 100).toFixed(2))}%`
const nepalDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Asia/Kathmandu' })

/** Rupees with at most two decimals as paisa, or null. */
function rupeesToPaisa(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  if (typeof n !== 'number' || !Number.isFinite(n)) return null
  const p = Math.round(n * 100)
  if (Math.abs(n * 100 - p) > 1e-6 || !Number.isSafeInteger(p)) return null
  return p
}

function ledgerSentence(reason: string): string {
  if (reason === 'over-cap') return `That would take the balance past ${rs(CAP)}.`
  if (reason === 'insufficient') return 'The balance does not cover this.'
  if (reason === 'no-account') return 'This vendor has no credit account.'
  if (reason === 'duplicate') return 'This was already recorded.'
  return 'The credit ledger refused this.'
}

/**
 * Each vendor's owners' email addresses. A seller the admin registered has no owner until its claim
 * link is used: its notices go to that link's address while the link works, and after it lapses to
 * the platform's notification address, so the admin sees that nobody claimed it (ownerRecipients).
 * The platform's own vendor never falls back.
 */
export async function ownerEmails(vendorIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (!vendorIds.length) return out
  const owners = await prisma.vendorMember.findMany({ where: { vendorId: { in: vendorIds }, isOwner: true }, select: { vendorId: true, profileId: true } })
  const profiles = owners.length ? await prisma.profile.findMany({ where: { id: { in: owners.map(o => o.profileId) } }, select: { id: true, email: true } }) : []
  const email = new Map(profiles.map(p => [p.id, p.email]))
  for (const o of owners) {
    const e = email.get(o.profileId)
    if (!e) continue
    out.set(o.vendorId, [...(out.get(o.vendorId) ?? []), e])
  }
  const unowned = vendorIds.filter(id => !out.has(id))
  if (!unowned.length) return out
  const vendors = await prisma.vendor.findMany({
    where: { id: { in: unowned }, isPlatform: false },
    select: { id: true, invites: { where: { asOwner: true, acceptedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take: 1, select: { email: true } } },
  })
  if (!vendors.length) return out
  const adminEmail = (await getSetting('ORDER_NOTIFICATION_EMAIL').catch(() => null)) ?? null
  for (const v of vendors) {
    const to = ownerRecipients({ isPlatform: false, owners: [], claimEmail: v.invites[0]?.email ?? null, adminEmail })
    if (to.length) out.set(v.id, to)
  }
  return out
}

async function mailOwners(vendorId: string, send: (to: string) => Promise<void>): Promise<void> {
  try {
    for (const to of (await ownerEmails([vendorId])).get(vendorId) ?? []) await send(to)
  } catch (e) {
    console.warn('[vendor-admin] mail failed (non-fatal):', e)
  }
}

async function floorPaisaNow(): Promise<number> {
  return (await getSellingSettings()).floorRs * 100
}

// ── Top-ups ──────────────────────────────────────────────────────────────────

/**
 * Approves a pending top-up, with the amount the statement shows when it differs. The amount is
 * checked before anything is written (above 0, whole paisa, under the balance cap). Then one
 * transaction: the conditional status flip and the TOPUP entry (which creates the account of a
 * vendor that has none). Null when there is no such request.
 */
export async function approveTopUp(id: string, input: { approvedRs?: number; note?: string }, adminId: string):
  Promise<{ ok: true; crossed: string | null } | { error: string } | null> {
  const request = await prisma.vendorTopUp.findUnique({ where: { id }, select: { vendorId: true, amountPaisa: true, status: true } })
  if (!request) return null
  let amountPaisa = request.amountPaisa
  if (input.approvedRs !== undefined && input.approvedRs !== null) {
    const p = rupeesToPaisa(input.approvedRs)
    if (p === null || p <= 0) return { error: 'The amount must be above 0, in rupees with at most two decimals.' }
    amountPaisa = p
  }
  if (amountPaisa <= 0) return { error: 'The amount must be above 0.' }
  const account = await prisma.vendorCreditAccount.findUnique({ where: { vendorId: request.vendorId }, select: { balancePaisa: true } })
  if ((account?.balancePaisa ?? 0) + amountPaisa > CAP) return { error: `That would take the balance past ${rs(CAP)}.` }
  if (request.status !== 'PENDING') return { error: ALREADY_TOPUP }

  const note = cleanNote(input.note)
  const floorPaisa = await floorPaisaNow()
  let crossed: string | null = null
  try {
    await prisma.$transaction(async tx => {
      const now = new Date()
      const flipped = await tx.$queryRaw<{ vendor_id: string }[]>`
        UPDATE vendor_top_ups SET status = 'APPROVED', approved_paisa = ${amountPaisa}, decided_by = ${adminId}, decided_at = ${now}, decision_note = ${note}
         WHERE id = ${id} AND status = 'PENDING'
        RETURNING vendor_id`
      if (!flipped.length) throw new Refusal(ALREADY_TOPUP)
      const r = await moveCredit(txDb(tx), {
        vendorId: flipped[0].vendor_id, kind: 'TOPUP', amountPaisa, floorPaisa, refType: 'TOPUP', refId: id, actorId: adminId, note,
      })
      if (!r.ok) throw new Refusal(ledgerSentence(r.reason))
      crossed = r.crossed
    }, TX_OPTIONS)
  } catch (e) {
    if (e instanceof Refusal) return { error: e.message }
    throw e
  }
  if (crossed === 'reopened') rebuild()
  void mailOwners(request.vendorId, to => sendTopUpDecided(to, { approved: true, amountPaisa, note }))
  return { ok: true, crossed }
}

/** One conditional statement. False when there is no such request. */
export async function rejectTopUp(id: string, note: string, adminId: string): Promise<boolean | { error: string }> {
  const n = cleanNote(note)
  if (!n) return { error: 'Write why it is rejected: the vendor reads it.' }
  const now = new Date()
  const rows = await prisma.$queryRaw<{ vendor_id: string; amount_paisa: number }[]>`
    UPDATE vendor_top_ups SET status = 'REJECTED', decided_by = ${adminId}, decided_at = ${now}, decision_note = ${n}
     WHERE id = ${id} AND status = 'PENDING'
    RETURNING vendor_id, amount_paisa`
  if (!rows.length) return (await prisma.vendorTopUp.count({ where: { id } })) ? { error: ALREADY } : false
  void mailOwners(rows[0].vendor_id, to => sendTopUpDecided(to, { approved: false, amountPaisa: Number(rows[0].amount_paisa), note: n }))
  return true
}

export interface TopUpQueueRow {
  id: string; vendorId: string; vendorName: string; method: string; amountPaisa: number; approvedPaisa: number | null
  reference: string; status: string; createdAt: Date; decidedAt: Date | null; decisionNote: string | null
  hasProof: boolean; proofType: string | null; referenceUsed: boolean; proofUsed: boolean
}

/**
 * The top-ups, pending first by age, or the last 50 decided. Each request is marked when an
 * approved top-up of any vendor carries the same normalized reference, and when an earlier request
 * of any vendor carried the same file.
 */
export async function listTopUpQueue(status: 'PENDING' | 'DECIDED'): Promise<TopUpQueueRow[]> {
  const pending = status === 'PENDING'
  const rows = await prisma.$queryRaw<{
    id: string; vendor_id: string; vendor_name: string; method: string; amount_paisa: number; approved_paisa: number | null
    reference: string; status: string; created_at: Date; decided_at: Date | null; decision_note: string | null
    has_proof: boolean; proof_type: string | null; reference_used: boolean; proof_used: boolean
  }[]>`
    SELECT t.id, t.vendor_id, v.name AS vendor_name, t.method, t.amount_paisa, t.approved_paisa, t.reference, t.status,
           t.created_at, t.decided_at, t.decision_note, (t.proof_file IS NOT NULL) AS has_proof, t.proof_type,
           EXISTS (SELECT 1 FROM vendor_top_ups o WHERE o.id <> t.id AND o.status = 'APPROVED' AND o.reference_key = t.reference_key) AS reference_used,
           (t.proof_sha256 IS NOT NULL AND EXISTS (SELECT 1 FROM vendor_top_ups o WHERE o.id <> t.id AND o.proof_sha256 = t.proof_sha256 AND o.created_at < t.created_at)) AS proof_used
      FROM vendor_top_ups t JOIN vendors v ON v.id = t.vendor_id
     WHERE (${pending} AND t.status = 'PENDING') OR (NOT ${pending} AND t.status <> 'PENDING')
     ORDER BY CASE WHEN ${pending} THEN t.created_at END ASC, t.decided_at DESC NULLS LAST
     LIMIT 50`
  return rows.map(r => ({
    id: r.id, vendorId: r.vendor_id, vendorName: r.vendor_name, method: r.method, amountPaisa: Number(r.amount_paisa),
    approvedPaisa: r.approved_paisa == null ? null : Number(r.approved_paisa), reference: r.reference, status: r.status,
    createdAt: r.created_at, decidedAt: r.decided_at, decisionNote: r.decision_note, hasProof: r.has_proof, proofType: r.proof_type,
    referenceUsed: r.reference_used, proofUsed: r.proof_used,
  }))
}

export async function topUpProofFile(id: string): Promise<string | null> {
  return (await prisma.vendorTopUp.findUnique({ where: { id }, select: { proofFile: true } }))?.proofFile ?? null
}

// ── Withdrawals ──────────────────────────────────────────────────────────────

/** Why paying this vendor back must wait, under a fraud or customer-harm seller ban; else null. */
async function withdrawalHold(vendorId: string): Promise<string | null> {
  const ban = await prisma.vendorBan.findFirst({ where: { vendorId, liftedAt: null }, select: { reason: true } })
  if (!ban || !HOLDING_BAN_REASONS.includes(ban.reason)) return null
  const windowDays = await getReturnWindowDays()
  const since = new Date(Date.now() - windowDays * 86_400_000)
  const waiting = await prisma.vendorOrder.count({
    where: { vendorId, OR: [{ stage: { in: OPEN_STAGES } }, { stage: 'DELIVERED', deliveredAt: { gt: since } }] },
  })
  return waiting > 0
    ? `This seller is banned for ${ban.reason === 'fraud' ? 'fraud' : 'harming customers'}. Pay it back once every order is closed and its ${windowDays}-day return window has passed (${waiting} still open or inside it).`
    : null
}

/**
 * Marks a pending withdrawal paid, after the money was sent: the conditional flip and the
 * WITHDRAWAL entry in one transaction (the balance may not fall under what is held; the floor
 * does not apply). Null when there is no such request.
 */
export async function payWithdrawal(id: string, input: { paymentReference: string; note?: string }, adminId: string):
  Promise<{ ok: true } | { error: string } | null> {
  const reference = typeof input.paymentReference === 'string' ? input.paymentReference.trim().slice(0, 120) : ''
  const request = await prisma.vendorWithdrawal.findUnique({ where: { id }, select: { vendorId: true, amountPaisa: true, status: true } })
  if (!request) return null
  if (!reference) return { error: 'Enter the payment reference of the transfer you made.' }
  if (request.status !== 'PENDING') return { error: ALREADY }
  const hold = await withdrawalHold(request.vendorId)
  if (hold) return { error: hold }
  const note = cleanNote(input.note)
  const floorPaisa = await floorPaisaNow()
  let crossed: string | null = null
  try {
    await prisma.$transaction(async tx => {
      const now = new Date()
      const flipped = await tx.$queryRaw<{ vendor_id: string; amount_paisa: number }[]>`
        UPDATE vendor_withdrawals SET status = 'PAID', payment_reference = ${reference}, decided_by = ${adminId}, decided_at = ${now}, decision_note = ${note}
         WHERE id = ${id} AND status = 'PENDING'
        RETURNING vendor_id, amount_paisa`
      if (!flipped.length) throw new Refusal(ALREADY)
      const r = await moveCredit(txDb(tx), {
        vendorId: flipped[0].vendor_id, kind: 'WITHDRAWAL', amountPaisa: Number(flipped[0].amount_paisa), floorPaisa,
        refType: 'WITHDRAWAL', refId: id, actorId: adminId, note,
      })
      if (!r.ok) throw new Refusal(NOT_COVERED)
      crossed = r.crossed
    }, TX_OPTIONS)
  } catch (e) {
    if (e instanceof Refusal) return { error: e.message }
    throw e
  }
  if (crossed === 'closed') rebuild()
  void mailOwners(request.vendorId, to => sendWithdrawalDecided(to, { paid: true, amountPaisa: request.amountPaisa, reference, note }))
  return { ok: true }
}

/** One conditional statement. False when there is no such request. */
export async function rejectWithdrawal(id: string, note: string, adminId: string): Promise<boolean | { error: string }> {
  const n = cleanNote(note)
  if (!n) return { error: 'Write why it is rejected: the vendor reads it.' }
  const now = new Date()
  const rows = await prisma.$queryRaw<{ vendor_id: string; amount_paisa: number }[]>`
    UPDATE vendor_withdrawals SET status = 'REJECTED', decided_by = ${adminId}, decided_at = ${now}, decision_note = ${n}
     WHERE id = ${id} AND status = 'PENDING'
    RETURNING vendor_id, amount_paisa`
  if (!rows.length) return (await prisma.vendorWithdrawal.count({ where: { id } })) ? { error: ALREADY } : false
  void mailOwners(rows[0].vendor_id, to => sendWithdrawalDecided(to, { paid: false, amountPaisa: Number(rows[0].amount_paisa), reference: null, note: n }))
  return true
}

export interface WithdrawalQueueRow {
  id: string; vendorId: string; vendorName: string; amountPaisa: number; payTo: string; status: string; createdAt: Date
  decidedAt: Date | null; paymentReference: string | null; decisionNote: string | null
  availablePaisa: number; openOrders: number; hold: string | null
}

export async function listWithdrawalQueue(status: 'PENDING' | 'DECIDED'): Promise<WithdrawalQueueRow[]> {
  const rows = await prisma.vendorWithdrawal.findMany({
    where: status === 'PENDING' ? { status: 'PENDING' } : { status: { not: 'PENDING' } },
    orderBy: status === 'PENDING' ? { createdAt: 'asc' } : { decidedAt: 'desc' },
    take: 50,
    select: {
      id: true, vendorId: true, amountPaisa: true, payTo: true, status: true, createdAt: true, decidedAt: true, paymentReference: true, decisionNote: true,
      vendor: { select: { name: true, creditAccount: { select: { balancePaisa: true, heldPaisa: true } } } },
    },
  })
  const ids = [...new Set(rows.map(r => r.vendorId))]
  const open = ids.length ? await prisma.vendorOrder.groupBy({ by: ['vendorId'], where: { vendorId: { in: ids }, stage: { in: OPEN_STAGES } }, _count: true }) : []
  const holds = new Map<string, string | null>()
  if (status === 'PENDING') for (const v of ids) holds.set(v, await withdrawalHold(v))
  return rows.map(r => ({
    id: r.id, vendorId: r.vendorId, vendorName: r.vendor.name, amountPaisa: r.amountPaisa, payTo: r.payTo, status: r.status,
    createdAt: r.createdAt, decidedAt: r.decidedAt, paymentReference: r.paymentReference, decisionNote: r.decisionNote,
    availablePaisa: r.vendor.creditAccount ? r.vendor.creditAccount.balancePaisa - r.vendor.creditAccount.heldPaisa : 0,
    openOrders: open.find(o => o.vendorId === r.vendorId)?._count ?? 0,
    hold: holds.get(r.vendorId) ?? null,
  }))
}

// ── Adjusting credit ─────────────────────────────────────────────────────────

/**
 * An ADJUSTMENT of either sign, with a note, keyed by the form's own random key so a double submit
 * moves credit once. Returning money to a vendor is a withdrawal, never a negative adjustment.
 * Null for a vendor that does not exist or is the platform's.
 */
export async function adjustCredit(vendorId: string, input: { rupees: number; note: string; key: string }, adminId: string):
  Promise<{ ok: true } | { error: string } | null> {
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { isPlatform: true } })
  if (!vendor || vendor.isPlatform) return null
  const amountPaisa = rupeesToPaisa(input.rupees)
  if (amountPaisa === null || amountPaisa === 0) return { error: 'Enter an amount in rupees, above or below 0, with at most two decimals.' }
  const note = cleanNote(input.note)
  if (!note) return { error: 'Write a note: why the credit is corrected.' }
  if (typeof input.key !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(input.key)) return { error: 'Reload the page and try again.' }
  const floorPaisa = await floorPaisaNow()
  let crossed: string | null = null
  try {
    await prisma.$transaction(async tx => {
      const db = txDb(tx)
      await ensureAccount(db, vendorId)
      const r = await moveCredit(db, { vendorId, kind: 'ADJUSTMENT', amountPaisa, floorPaisa, refType: 'ADJUSTMENT', refId: input.key, actorId: adminId, note })
      if (!r.ok && r.reason !== 'duplicate') {
        throw new Refusal(r.reason === 'insufficient' ? 'The balance would fall under what is held for open orders.' : ledgerSentence(r.reason))
      }
      if (r.ok) crossed = r.crossed
    }, TX_OPTIONS)
  } catch (e) {
    if (e instanceof Refusal) return { error: e.message }
    throw e
  }
  if (crossed) rebuild()
  return { ok: true }
}

export interface VendorCreditView {
  account: { balancePaisa: number; heldPaisa: number; availablePaisa: number } | null
  floorPaisa: number; warnPaisa: number
  entries: { id: string; kind: string; amountPaisa: number; heldDeltaPaisa: number; balanceAfterPaisa: number; heldAfterPaisa: number; refType: string; refId: string; orderCode: string | null; note: string | null; actor: string | null; createdAt: Date }[]
  total: number; page: number; totalPages: number
}

/** A vendor's account and its ledger, newest first, 25 a page. Null for the platform's vendor or none. */
export async function vendorCredit(vendorId: string, page = 1): Promise<VendorCreditView | null> {
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { isPlatform: true } })
  if (!vendor || vendor.isPlatform) return null
  const size = 25
  const [settings, account, total] = await Promise.all([
    getSellingSettings(),
    prisma.vendorCreditAccount.findUnique({ where: { vendorId }, select: { balancePaisa: true, heldPaisa: true } }),
    prisma.vendorCreditEntry.count({ where: { vendorId } }),
  ])
  const totalPages = Math.max(1, Math.ceil(total / size))
  const p = Math.min(Math.max(1, Math.floor(page) || 1), totalPages)
  const rows = await prisma.vendorCreditEntry.findMany({
    where: { vendorId }, orderBy: { seq: 'desc' }, skip: (p - 1) * size, take: size,
    select: { id: true, kind: true, amountPaisa: true, heldDeltaPaisa: true, balanceAfterPaisa: true, heldAfterPaisa: true, refType: true, refId: true, note: true, actorId: true, createdAt: true },
  })
  const orderIds = rows.filter(r => r.refType === 'ORDER').map(r => r.refId)
  const [orders, actors] = await Promise.all([
    // any-order: the codes of this vendor's own orders named by its ledger
    orderIds.length ? prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, orderCode: true } }) : [],
    profileNames(rows.map(r => r.actorId)),
  ])
  const code = new Map(orders.map(o => [o.id, o.orderCode]))
  return {
    account: account ? { ...account, availablePaisa: account.balancePaisa - account.heldPaisa } : null,
    floorPaisa: settings.floorRs * 100, warnPaisa: settings.warnRs * 100,
    entries: rows.map(r => ({
      id: r.id, kind: r.kind, amountPaisa: r.amountPaisa, heldDeltaPaisa: r.heldDeltaPaisa, balanceAfterPaisa: r.balanceAfterPaisa,
      heldAfterPaisa: r.heldAfterPaisa, refType: r.refType, refId: r.refId, orderCode: code.get(r.refId) ?? null, note: r.note,
      actor: r.actorId ? actors.get(r.actorId) ?? null : null, createdAt: r.createdAt,
    })),
    total, page: p, totalPages,
  }
}

async function profileNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))]
  if (!unique.length) return new Map()
  const rows = await prisma.profile.findMany({ where: { id: { in: unique } }, select: { id: true, name: true, email: true } })
  return new Map(rows.map(r => [r.id, r.name || r.email]))
}

// ── Rates and settings: who, when, and from when ─────────────────────────────

type Tx = Prisma.TransactionClient
type Scope = 'DEFAULT' | 'VENDOR' | 'CATEGORY' | 'SETTING'

/** A newer change of the same thing replaces one still waiting for its day: the tick must never write the older one. */
async function supersede(tx: Tx, scope: Scope, scopeId: string | null): Promise<void> {
  await tx.commissionChange.deleteMany({ where: { scope, scopeId, appliedAt: null } })
}

const NOTHING_WAITING = 'No change is waiting any more: it may have taken effect already. Reload to see the figure in force.'

/** True when a change of this scope is waiting for its day. */
async function hasPending(scope: Scope, scopeId: string | null): Promise<boolean> {
  return (await prisma.commissionChange.count({ where: { scope, scopeId, appliedAt: null } })) > 0
}

/**
 * Takes back the change of one scope still waiting for its day: the value in force stays. The
 * waiting change it took back (for the mail), or null when the tick wrote it first.
 */
async function withdrawPending(scope: Scope, scopeId: string | null): Promise<{ newBps: number | null; newValue: string | null; effectiveAt: Date } | null> {
  return prisma.$transaction(async tx => {
    const rows = await tx.commissionChange.findMany({ where: { scope, scopeId, appliedAt: null }, orderBy: { effectiveAt: 'desc' }, take: 1, select: { newBps: true, newValue: true, effectiveAt: true } })
    const gone = await tx.commissionChange.deleteMany({ where: { scope, scopeId, appliedAt: null } })
    return gone.count > 0 && rows[0] ? rows[0] : null
  }, TX_OPTIONS)
}

/** One sentence for a withdrawn change, for the mail to the sellers who were told it was coming. */
function withdrawnText(kind: 'default' | 'vendor' | 'category' | 'floor', m: {
  to: number | null; stays: number | null; defaultBps: number; category?: string; effectiveAt: Date
}): string {
  const on = `planned for ${nepalDate(m.effectiveAt)}`
  if (kind === 'floor') return `The change of the credit level at which shops stop taking orders to ${rs((m.to ?? 0) * 100)}, ${on}, is withdrawn. It stays at ${rs((m.stays ?? 0) * 100)}.`
  if (kind === 'vendor') {
    const stays = m.stays == null ? 'The standard rates still apply.' : `Your own rate stays at ${pct(m.stays)}.`
    return `The change of your commission rate ${on} is withdrawn. ${stays}`
  }
  const to = pct(m.to ?? m.defaultBps)
  const stays = pct(m.stays ?? m.defaultBps)
  if (kind === 'category') return `The change of the commission rate for ${m.category} to ${to}, ${on}, is withdrawn. It stays at ${stays}.`
  return `The change of your commission rate to ${to}, ${on}, is withdrawn. It stays at ${stays}.`
}

async function writeSetting(tx: Tx, key: string, value: string): Promise<void> {
  await tx.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
}

/** Writes one recorded change's value: the setting, the vendor's override, or the category's rate. */
async function applyChange(tx: Tx, c: { scope: string; scopeId: string | null; newBps: number | null; newValue: string | null }): Promise<void> {
  if (c.scope === 'DEFAULT' && c.newBps != null) await writeSetting(tx, SELLING_KEYS.commissionBps, String(c.newBps))
  else if (c.scope === 'VENDOR' && c.scopeId) await tx.vendor.update({ where: { id: c.scopeId }, data: { commissionBps: c.newBps } })
  else if (c.scope === 'CATEGORY' && c.scopeId) {
    if (c.newBps == null) await tx.categoryCommission.deleteMany({ where: { categoryId: c.scopeId } })
    else await tx.categoryCommission.upsert({ where: { categoryId: c.scopeId }, create: { categoryId: c.scopeId, bps: c.newBps }, update: { bps: c.newBps } })
  } else if (c.scope === 'SETTING' && c.scopeId && c.newValue != null) await writeSetting(tx, c.scopeId, c.newValue)
}

async function record(tx: Tx, c: {
  scope: Scope; scopeId: string | null; oldBps?: number | null; newBps?: number | null; oldValue?: string | null; newValue?: string | null
  effectiveAt: Date; now: boolean; actorId: string
}): Promise<void> {
  await supersede(tx, c.scope, c.scopeId)
  await tx.commissionChange.create({
    data: {
      scope: c.scope, scopeId: c.scopeId, oldBps: c.oldBps ?? null, newBps: c.newBps ?? null, oldValue: c.oldValue ?? null, newValue: c.newValue ?? null,
      effectiveAt: c.effectiveAt, appliedAt: c.now ? c.effectiveAt : null, actorId: c.actorId,
    },
  })
  if (c.now) await applyChange(tx, { scope: c.scope, scopeId: c.scopeId, newBps: c.newBps ?? null, newValue: c.newValue ?? null })
}

/** One sentence per change, for the mail. */
function changeText(kind: 'default' | 'vendor' | 'category' | 'floor', m: {
  from: number | null; to: number | null; defaultBps: number; category?: string; effectiveAt: Date; ahead: boolean
}): string {
  const verb = m.ahead ? 'changes' : 'changed'
  const on = `on ${nepalDate(m.effectiveAt)}`
  if (kind === 'floor') return `The credit level at which shops stop taking orders ${verb} from ${rs((m.from ?? 0) * 100)} to ${rs((m.to ?? 0) * 100)} ${on}.`
  if (kind === 'vendor' && m.to == null && m.from != null) return `Your own commission rate of ${pct(m.from)} ${m.ahead ? 'ends' : 'ended'} ${on}; the standard rates apply.`
  const from = m.from ?? m.defaultBps
  const to = m.to ?? m.defaultBps
  if (kind === 'category') return `The commission rate for ${m.category} ${verb} from ${pct(from)} to ${pct(to)} ${on}.`
  return `Your commission rate ${verb} from ${pct(from)} to ${pct(to)} ${on}.`
}

async function mailMany(vendorIds: string[], text: string): Promise<void> {
  try {
    const emails = await ownerEmails(vendorIds)
    for (const v of vendorIds) for (const to of emails.get(v) ?? []) await sendRateChange(to, { text })
  } catch (e) {
    console.warn('[vendor-admin] rate mail failed (non-fatal):', e)
  }
}

const SELLING_VENDOR_SQL = Prisma.sql`SELECT DISTINCT v.id FROM vendors v JOIN shops s ON s.vendor_id = v.id
  WHERE NOT v.is_platform AND s.selling_since IS NOT NULL AND s.status <> 'ARCHIVED'`

async function vendorsWithoutOverride(): Promise<string[]> {
  return (await prisma.vendor.findMany({ where: { isPlatform: false, commissionBps: null, status: { in: ['ACTIVE', 'SUSPENDED'] } }, select: { id: true } })).map(v => v.id)
}

/**
 * A vendor's own rate (a percent; null or '' takes it away). Effective today, or on a later day
 * when one is given. Null for a vendor that does not exist or is the platform's.
 */
export async function setVendorRate(vendorId: string, raw: unknown, adminId: string, effectiveOn?: string, opts: { withdrawOnly?: boolean } = {}):
  Promise<{ ok: true; effectiveAt: Date; withdrawn?: true } | { error: string } | null> {
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { isPlatform: true, commissionBps: true } })
  if (!vendor || vendor.isPlatform) return null
  let newBps: number | null = null
  if (raw !== null && raw !== undefined && raw !== '') {
    const p = parseBps(raw)
    if ('error' in p) return { error: p.error }
    newBps = p.bps
  }
  const decision = pendingDecision(newBps, vendor.commissionBps, await hasPending('VENDOR', vendorId))
  if (decision === 'withdraw') {
    const gone = await withdrawPending('VENDOR', vendorId)
    if (gone) {
      const defaultBps = (await getSellingSettings()).commissionBps
      void mailMany([vendorId], withdrawnText('vendor', { to: gone.newBps, stays: vendor.commissionBps, defaultBps, effectiveAt: gone.effectiveAt }))
      return { ok: true, effectiveAt: new Date(), withdrawn: true }
    }
  }
  if (opts.withdrawOnly) return { error: NOTHING_WAITING }
  if (decision !== 'change') return { error: 'That is already its rate.' }
  const now = new Date()
  const when = effectiveAtFor(effectiveOn, now)
  if ('error' in when) return when
  await prisma.$transaction(tx => record(tx, {
    scope: 'VENDOR', scopeId: vendorId, oldBps: vendor.commissionBps, newBps, effectiveAt: when.at, now: when.now, actorId: adminId,
  }), TX_OPTIONS)
  const defaultBps = (await getSellingSettings()).commissionBps
  void mailMany([vendorId], changeText('vendor', { from: vendor.commissionBps, to: newBps, defaultBps, effectiveAt: when.at, ahead: !when.now }))
  return { ok: true, effectiveAt: when.at }
}

/** A category's rate (a percent; null or '' takes it away). Null for a category that does not exist. */
export async function setCategoryRate(categoryId: string, raw: unknown, adminId: string, effectiveOn?: string, opts: { withdrawOnly?: boolean } = {}):
  Promise<{ ok: true; effectiveAt: Date; withdrawn?: true } | { error: string } | null> {
  const category = await prisma.category.findUnique({ where: { id: categoryId }, select: { name: true } })
  if (!category) return null
  const current = await prisma.categoryCommission.findUnique({ where: { categoryId }, select: { bps: true } })
  let newBps: number | null = null
  if (raw !== null && raw !== undefined && raw !== '') {
    const p = parseBps(raw)
    if ('error' in p) return { error: p.error }
    newBps = p.bps
  }
  const oldBps = current?.bps ?? null
  const affectedVendors = () => prisma.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT v.id FROM vendors v JOIN shops s ON s.vendor_id = v.id JOIN products p ON p.shop_id = s.id
     WHERE NOT v.is_platform AND v.commission_bps IS NULL AND p.category_id = ${categoryId}`
  const decision = pendingDecision(newBps, oldBps, await hasPending('CATEGORY', categoryId))
  if (decision === 'withdraw') {
    const gone = await withdrawPending('CATEGORY', categoryId)
    if (gone) {
      const defaultBps = (await getSellingSettings()).commissionBps
      const text = withdrawnText('category', { to: gone.newBps, stays: oldBps, defaultBps, category: category.name, effectiveAt: gone.effectiveAt })
      void affectedVendors().then(rows => mailMany(rows.map(a => a.id), text)).catch(e => console.warn('[vendor-admin] rate mail failed (non-fatal):', e))
      return { ok: true, effectiveAt: new Date(), withdrawn: true }
    }
  }
  if (opts.withdrawOnly) return { error: NOTHING_WAITING }
  if (decision !== 'change') return { error: 'That is already its rate.' }
  const now = new Date()
  const when = effectiveAtFor(effectiveOn, now)
  if ('error' in when) return when
  await prisma.$transaction(tx => record(tx, { scope: 'CATEGORY', scopeId: categoryId, oldBps, newBps, effectiveAt: when.at, now: when.now, actorId: adminId }), TX_OPTIONS)
  const defaultBps = (await getSellingSettings()).commissionBps
  const affected = await affectedVendors()
  void mailMany(affected.map(a => a.id), changeText('category', { from: oldBps, to: newBps, defaultBps, category: category.name, effectiveAt: when.at, ahead: !when.now }))
  return { ok: true, effectiveAt: when.at }
}

async function storedSettings(): Promise<Record<string, string>> {
  const keys = [...Object.values(SELLING_KEYS), ...Object.values(SELLING_TEXT_KEYS)]
  const rows = await prisma.appSetting.findMany({ where: { key: { in: keys } }, select: { key: true, value: true } })
  return Object.fromEntries(rows.map(r => [r.key, r.value]))
}

/** What the form shows for each setting now: numbers in force, texts as stored. */
function currentValues(stored: Record<string, string>): Record<string, string> {
  const numbers = parseSellingSettings(stored)
  const out: Record<string, string> = {}
  for (const [field, key] of Object.entries(SELLING_KEYS)) out[key] = String(numbers[field as keyof typeof SELLING_DEFAULTS])
  for (const key of Object.values(SELLING_TEXT_KEYS)) out[key] = stored[key] ?? (key === SELLING_TEXT_KEYS.courierList || key === SELLING_TEXT_KEYS.holidays ? '[]' : '')
  return out
}

/**
 * The only writer of the VENDOR_ selling settings. Validated as a whole; each changed key gets a
 * commission_changes row with the admin. The default rate and the floor take the "takes effect
 * on" day (a day ahead is only recorded; the tick writes it); every other setting applies now.
 */
export async function saveSellingSettings(raw: unknown, adminId: string, effectiveOn?: string, opts: { withdrawOnly?: boolean } = {}): Promise<{ ok: true; changed: number } | { error: string }> {
  const stored = await storedSettings()
  const current = parseSellingSettings(stored)
  const checked = validateSellingPatch(raw, current)
  if ('error' in checked) return checked
  const now = new Date()
  const datable = new Set([SELLING_KEYS.commissionBps, SELLING_KEYS.floorRs])
  const before = currentValues(stored)
  const changed = Object.entries(checked.values).filter(([key, value]) => before[key] !== value)
  // The default rate or the floor sent at its value in force while a change of it waits for its
  // day: that change is taken back, and the sellers who were told of it are told it is withdrawn.
  const withdrawing: string[] = []
  for (const key of datable) {
    if (!(key in checked.values)) continue
    const scope: Scope = key === SELLING_KEYS.commissionBps ? 'DEFAULT' : 'SETTING'
    const scopeId = scope === 'DEFAULT' ? null : key
    if (pendingDecision(checked.values[key], before[key], await hasPending(scope, scopeId)) === 'withdraw') withdrawing.push(key)
  }
  // A withdraw button never changes a value: if the waiting change has already been written, it says so.
  if (opts.withdrawOnly && (changed.length || !withdrawing.length)) return { error: NOTHING_WAITING }
  if (!changed.length && !withdrawing.length) return { ok: true, changed: 0 }
  const when = effectiveAtFor(effectiveOn, now)
  if ('error' in when && changed.some(([k]) => datable.has(k))) return when
  const dated = 'error' in when ? { at: now, now: true } : when

  let withdrawn = 0
  for (const key of withdrawing) {
    const isRate = key === SELLING_KEYS.commissionBps
    const gone = await withdrawPending(isRate ? 'DEFAULT' : 'SETTING', isRate ? null : key)
    if (!gone) continue
    withdrawn++
    if (isRate) {
      const text = withdrawnText('default', { to: gone.newBps, stays: current.commissionBps, defaultBps: current.commissionBps, effectiveAt: gone.effectiveAt })
      void vendorsWithoutOverride().then(ids => mailMany(ids, text)).catch(e => console.warn('[vendor-admin] rate mail failed (non-fatal):', e))
    } else {
      const text = withdrawnText('floor', { to: gone.newValue == null ? null : Number(gone.newValue), stays: current.floorRs, defaultBps: current.commissionBps, effectiveAt: gone.effectiveAt })
      void prisma.$queryRaw<{ id: string }[]>(SELLING_VENDOR_SQL).then(rows => mailMany(rows.map(r => r.id), text)).catch(e => console.warn('[vendor-admin] rate mail failed (non-fatal):', e))
    }
  }
  if (opts.withdrawOnly && !withdrawn) return { error: NOTHING_WAITING }
  if (!changed.length) return { ok: true, changed: withdrawn }

  await prisma.$transaction(async tx => {
    for (const [key, value] of changed) {
      if (key === SELLING_KEYS.commissionBps) {
        await record(tx, { scope: 'DEFAULT', scopeId: null, oldBps: current.commissionBps, newBps: Number(value), effectiveAt: dated.at, now: dated.now, actorId: adminId })
      } else if (key === SELLING_KEYS.floorRs) {
        await record(tx, { scope: 'SETTING', scopeId: key, oldValue: before[key], newValue: value, effectiveAt: dated.at, now: dated.now, actorId: adminId })
      } else {
        await record(tx, { scope: 'SETTING', scopeId: key, oldValue: stored[key] ?? null, newValue: value, effectiveAt: now, now: true, actorId: adminId })
      }
    }
  }, TX_OPTIONS)
  invalidateSellingSettings()

  const keys = new Set(changed.map(([k]) => k))
  // The floor decides which selling shops are open: the cached storefront follows at once.
  if (keys.has(SELLING_KEYS.floorRs) && dated.now) rebuild()
  if (keys.has(SELLING_KEYS.commissionBps)) {
    const text = changeText('default', { from: current.commissionBps, to: Number(checked.values[SELLING_KEYS.commissionBps]), defaultBps: current.commissionBps, effectiveAt: dated.at, ahead: !dated.now })
    void vendorsWithoutOverride().then(ids => mailMany(ids, text))
  }
  if (keys.has(SELLING_KEYS.floorRs)) {
    const text = changeText('floor', { from: current.floorRs, to: Number(checked.values[SELLING_KEYS.floorRs]), defaultBps: current.commissionBps, effectiveAt: dated.at, ahead: !dated.now })
    void prisma.$queryRaw<{ id: string }[]>(SELLING_VENDOR_SQL).then(rows => mailMany(rows.map(r => r.id), text))
  }
  return { ok: true, changed: changed.length + withdrawn }
}

/** Writes every recorded change whose day has come, oldest first, each in its own transaction. */
export async function applyDueChanges(now: Date): Promise<number> {
  const due = await prisma.commissionChange.findMany({
    where: { appliedAt: null, effectiveAt: { lte: now } }, orderBy: [{ effectiveAt: 'asc' }, { createdAt: 'asc' }], select: { id: true },
  })
  let applied = 0
  let floor = false
  for (const { id } of due) {
    const done = await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw<{ scope: string; scope_id: string | null; new_bps: number | null; new_value: string | null }[]>`
        SELECT scope, scope_id, new_bps, new_value FROM commission_changes WHERE id = ${id} AND applied_at IS NULL FOR UPDATE SKIP LOCKED`
      const c = rows[0]
      if (!c) return null
      await applyChange(tx, { scope: c.scope, scopeId: c.scope_id, newBps: c.new_bps == null ? null : Number(c.new_bps), newValue: c.new_value })
      await tx.commissionChange.update({ where: { id }, data: { appliedAt: now } })
      return c
    }, TX_OPTIONS)
    if (done) {
      applied++
      if (done.scope === 'SETTING' && done.scope_id === SELLING_KEYS.floorRs) floor = true
    }
  }
  if (applied) invalidateSellingSettings()
  if (floor) rebuild()
  return applied
}

export interface ChangeRow {
  id: string; scope: string; scopeId: string | null; label: string; oldText: string | null; newText: string | null
  effectiveAt: Date; appliedAt: Date | null; actor: string | null; createdAt: Date
}

const SETTING_LABELS: Record<string, string> = {
  [SELLING_KEYS.commissionBps]: 'Default commission', [SELLING_KEYS.floorRs]: 'Credit floor', [SELLING_KEYS.warnRs]: 'Low-credit warning',
  [SELLING_KEYS.acceptHours]: 'Accept window', [SELLING_KEYS.handoverDays]: 'Hand-over days', [SELLING_KEYS.manualCloseDays]: 'Close days, hand-entered',
  [SELLING_KEYS.courierSilentDays]: 'Courier silent days', [SELLING_KEYS.deliveryMaxRs]: 'Delivery charge maximum', [SELLING_KEYS.topupMinRs]: 'Minimum top-up',
  [SELLING_TEXT_KEYS.topupText]: 'Payment instructions', [SELLING_TEXT_KEYS.topupQr]: 'Payment QR picture', [SELLING_TEXT_KEYS.courierHelp]: 'Courier help text',
  [SELLING_TEXT_KEYS.courierList]: 'Couriers a seller may name', [SELLING_TEXT_KEYS.holidays]: 'Public holidays',
}

/** The history of changes, newest first: of the settings (scope 'settings'), or of every category rate. */
export async function changeHistory(which: 'settings' | 'categories', take = 50): Promise<ChangeRow[]> {
  const rows = await prisma.commissionChange.findMany({
    where: which === 'settings' ? { scope: { in: ['DEFAULT', 'SETTING'] } } : { scope: 'CATEGORY' },
    orderBy: { createdAt: 'desc' }, take,
  })
  const [actors, categories] = await Promise.all([
    profileNames(rows.map(r => r.actorId)),
    which === 'categories' ? prisma.category.findMany({ where: { id: { in: rows.map(r => r.scopeId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }) : [],
  ])
  const catName = new Map(categories.map(c => [c.id, c.name]))
  const text = (bps: number | null, value: string | null, key: string | null) => {
    if (bps != null) return pct(bps)
    if (value == null) return null
    if (key && (key === SELLING_KEYS.floorRs || key === SELLING_KEYS.warnRs || key === SELLING_KEYS.deliveryMaxRs || key === SELLING_KEYS.topupMinRs) && /^\d+$/.test(value)) return rs(Number(value) * 100)
    return value.length > 140 ? `${value.slice(0, 140)}...` : value
  }
  return rows.map(r => ({
    id: r.id, scope: r.scope, scopeId: r.scopeId,
    label: r.scope === 'DEFAULT' ? 'Default commission' : r.scope === 'CATEGORY' ? catName.get(r.scopeId ?? '') ?? 'A removed category' : SETTING_LABELS[r.scopeId ?? ''] ?? r.scopeId ?? '',
    oldText: r.scope === 'CATEGORY' && r.oldBps == null ? 'Default' : text(r.oldBps, r.oldValue, r.scopeId),
    newText: r.scope === 'CATEGORY' && r.newBps == null ? 'Default' : text(r.newBps, r.newValue, r.scopeId),
    effectiveAt: r.effectiveAt, appliedAt: r.appliedAt, actor: actors.get(r.actorId) ?? null, createdAt: r.createdAt,
  }))
}

/** What the settings card reads: values in force, the texts, the changes waiting for their day, today in Nepal. */
export async function sellingSettingsView() {
  const stored = await storedSettings()
  const numbers = parseSellingSettings(stored)
  const texts = parseSellingTexts(stored)
  const pending = await prisma.commissionChange.findMany({
    where: { appliedAt: null, scope: { in: ['DEFAULT', 'SETTING'] } }, orderBy: { effectiveAt: 'asc' },
    select: { scope: true, scopeId: true, newBps: true, newValue: true, effectiveAt: true },
  })
  return {
    numbers, texts: { topupText: texts.topupText, topupQr: stored[SELLING_TEXT_KEYS.topupQr] ?? '', courierHelp: texts.courierHelp, couriers: texts.couriers, holidays: texts.holidays },
    pending: pending.map(p => ({
      field: p.scope === 'DEFAULT' ? 'commissionBps' : p.scopeId === SELLING_KEYS.floorRs ? 'floorRs' : p.scopeId,
      value: p.newBps ?? (p.newValue != null && /^\d+$/.test(p.newValue) ? Number(p.newValue) : p.newValue), effectiveAt: p.effectiveAt,
    })),
    today: nepalToday(new Date()),
    history: await changeHistory('settings'),
  }
}

/** Every category with its own rate (or none), and the changes waiting for their day. */
export async function categoryRatesView() {
  const [categories, rates, pending, settings] = await Promise.all([
    prisma.category.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    prisma.categoryCommission.findMany({ select: { categoryId: true, bps: true } }),
    prisma.commissionChange.findMany({ where: { appliedAt: null, scope: 'CATEGORY' }, select: { scopeId: true, newBps: true, effectiveAt: true } }),
    getSellingSettings(),
  ])
  const rate = new Map(rates.map(r => [r.categoryId, r.bps]))
  const waiting = new Map(pending.map(p => [p.scopeId, p]))
  return {
    defaultBps: settings.commissionBps,
    today: nepalToday(new Date()),
    categories: categories.map(c => ({
      id: c.id, name: c.name, bps: rate.get(c.id) ?? null,
      pending: waiting.has(c.id) ? { bps: waiting.get(c.id)!.newBps, effectiveAt: waiting.get(c.id)!.effectiveAt } : null,
    })),
    history: await changeHistory('categories'),
  }
}

// ── Suspending, banning ──────────────────────────────────────────────────────

/**
 * For a suspension (and a seller ban): an admin cancel of every NEW, ACCEPTED and PACKED order
 * of the vendor, holds released and stock back. HANDED_OVER orders finish. Sponsored bookings
 * join here with Task 30.
 */
export async function suspendVendorOrders(vendorId: string, adminId: string): Promise<{ cancelled: number; left: number }> {
  return cancelOpenOrdersOfVendor(vendorId, adminId, 'Cancelled because the vendor was suspended or banned.')
}

/** For a shop ban: the same, for one shop's orders. */
export async function cancelShopOrders(shopId: string, adminId: string): Promise<{ cancelled: number; left: number }> {
  const open = await prisma.vendorOrder.findMany({ where: { shopId, stage: { in: CANCELLABLE } }, select: { orderId: true }, orderBy: { createdAt: 'asc' } })
  let cancelled = 0
  for (const { orderId } of open) {
    const r = await actOnVendorOrder(orderId, 'admin-cancel', { actor: 'admin', profileId: adminId, note: 'Cancelled because the shop was banned.' }).catch(() => null)
    if (r?.ok && r.stage === 'CANCELLED') cancelled++
  }
  return { cancelled, left: open.length - cancelled }
}

/** For a product block with "Cancel the open orders": the admin cancel of each open seller order holding one of them. */
export async function cancelOrdersHolding(productIds: string[], adminId: string): Promise<{ cancelled: number; left: number }> {
  if (!productIds.length) return { cancelled: 0, left: 0 }
  const rows = await prisma.$queryRaw<{ order_id: string }[]>`
    SELECT DISTINCT vo.order_id FROM vendor_orders vo JOIN order_items oi ON oi.order_id = vo.order_id
     WHERE vo.stage IN ('NEW', 'ACCEPTED', 'PACKED') AND oi.product_id = ANY(${productIds}::text[])`
  let cancelled = 0
  for (const { order_id } of rows) {
    const r = await actOnVendorOrder(order_id, 'admin-cancel', { actor: 'admin', profileId: adminId, note: 'Cancelled because a product in it was blacklisted.' }).catch(() => null)
    if (r?.ok && r.stage === 'CANCELLED') cancelled++
  }
  return { cancelled, left: rows.length - cancelled }
}

// ── Vendor orders ────────────────────────────────────────────────────────────

export type OrderList = 'decide' | 'stuck' | 'rejections'
export const ADMIN_ORDER_ACTIONS = ['admin-cancel', 'admin-delivered', 'admin-returned', 'admin-release', 'admin-charge', 'admin-lost', 'admin-late-delivered'] as const
export type AdminOrderAction = (typeof ADMIN_ORDER_ACTIONS)[number] | 'refund'
const PAGE = 25

export interface AdminOrderRow {
  orderId: string; orderCode: string | null; shopId: string; shopName: string; stage: string; settlement: string
  commissionPaisa: number; total: number; placedAt: Date; late: boolean; reviewReason: string | null; reviewSince: Date | null
  ageDays: number | null; cancelledBy: string | null; cancelReason: string | null
}

/**
 * Every vendor order, filtered by shop, stage and lateness, or one of the three lists: decide
 * (every order with a review reason, oldest first), stuck (handed to a courier with no courier
 * news for the silent days), rejections (seller cancellations with their reasons).
 */
export async function listVendorOrders(f: { shop?: string; stage?: string; late?: boolean; list?: OrderList; page?: number }):
  Promise<{ orders: AdminOrderRow[]; total: number; page: number; totalPages: number; shops: { id: string; name: string }[]; silentDays: number }> {
  const settings = await getSellingSettings()
  const where: Prisma.VendorOrderWhereInput = {}
  if (f.shop) where.shopId = f.shop
  if (f.stage) where.stage = f.stage
  if (f.late) where.late = true
  let orderBy: Prisma.VendorOrderOrderByWithRelationInput[] = [{ createdAt: 'desc' }]
  if (f.list === 'decide') { where.reviewReason = { not: null }; orderBy = [{ reviewSince: 'asc' }, { createdAt: 'asc' }] }
  if (f.list === 'rejections') { where.cancelledBy = 'SELLER'; orderBy = [{ cancelledAt: 'desc' }] }
  if (f.list === 'stuck') {
    const cutoff = new Date(Date.now() - settings.courierSilentDays * 86_400_000)
    const ids = await prisma.$queryRaw<{ order_id: string }[]>`
      SELECT vo.order_id FROM vendor_orders vo
       WHERE vo.stage = 'HANDED_OVER'
         AND EXISTS (SELECT 1 FROM shipments s WHERE s.order_id = vo.order_id AND s.provider <> 'MANUAL' AND s.cancelled_at IS NULL)
         AND COALESCE((SELECT max(s.last_event_at) FROM shipments s WHERE s.order_id = vo.order_id), vo.handed_over_at, vo.created_at) < ${cutoff}`
    where.orderId = { in: ids.map(i => i.order_id) }
    orderBy = [{ handedOverAt: 'asc' }]
  }
  const total = await prisma.vendorOrder.count({ where })
  const totalPages = Math.max(1, Math.ceil(total / PAGE))
  const page = Math.min(Math.max(1, Math.floor(f.page ?? 1) || 1), totalPages)
  const rows = await prisma.vendorOrder.findMany({
    where, orderBy, skip: (page - 1) * PAGE, take: PAGE,
    select: {
      orderId: true, shopId: true, stage: true, settlement: true, commissionPaisa: true, late: true, reviewReason: true, reviewSince: true,
      cancelledBy: true, cancelReason: true, createdAt: true,
      order: { select: { orderCode: true, total: true } },
    },
  })
  const shops = await prisma.shop.findMany({ where: { vendor: { isPlatform: false } }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
  const name = new Map(shops.map(s => [s.id, s.name]))
  const now = Date.now()
  return {
    orders: rows.map(r => ({
      orderId: r.orderId, orderCode: r.order.orderCode, shopId: r.shopId, shopName: name.get(r.shopId) ?? 'A removed shop', stage: r.stage,
      settlement: r.settlement, commissionPaisa: r.commissionPaisa, total: r.order.total, placedAt: r.createdAt, late: r.late,
      reviewReason: r.reviewReason, reviewSince: r.reviewSince,
      ageDays: r.reviewSince ? Math.max(0, Math.floor((now - r.reviewSince.getTime()) / 86_400_000)) : null,
      cancelledBy: r.cancelledBy, cancelReason: r.cancelReason,
    })),
    total, page, totalPages, shops, silentDays: settings.courierSilentDays,
  }
}

/** Which admin actions the state machine allows for this order now, and whether a commission can be given back. */
function allowedActions(o: { stage: Stage; settlement: string; late: boolean; reviewReason: string | null }, shipment: { evidence: string } | null, refunded: boolean): AdminOrderAction[] {
  const facts = { stage: o.stage, settlement: o.settlement, hasShipment: !!shipment, evidence: (shipment?.evidence ?? null) as 'COURIER' | 'MANUAL' | null, late: o.late, reviewReason: o.reviewReason }
  const out: AdminOrderAction[] = ADMIN_ORDER_ACTIONS.filter(a => transition(facts, a, 'admin', undefined, a === 'admin-returned' ? 'UNKNOWN' : undefined).ok)
  if (o.settlement === 'CHARGED' && !refunded) out.push('refund')
  return out
}

/** One vendor order with everything the admin decides on. Null when it is not a vendor order. */
export async function getVendorOrderAdmin(orderId: string) {
  const vo = await prisma.vendorOrder.findUnique({ where: { orderId } })
  if (!vo) return null
  // any-order: the vendor order found above, with its customer, for the admin
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true, orderCode: true, name: true, phone: true, email: true, address: true, house: true, road: true, city: true,
      subtotal: true, deliveryCharge: true, total: true, codAmount: true, status: true, createdAt: true, checkoutId: true, packageNo: true, packageCount: true,
      items: { select: { id: true, productId: true, quantity: true, price: true, name: true, variantTitle: true } },
    },
  })
  if (!order) return null
  const [shop, vendor, logs, shipments, entries] = await Promise.all([
    prisma.shop.findUnique({ where: { id: vo.shopId }, select: { id: true, name: true, phone: true } }),
    prisma.vendor.findUnique({ where: { id: vo.vendorId }, select: { id: true, name: true, status: true } }),
    // any-order: this vendor order's own timeline
    prisma.orderStatusLog.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' }, select: { id: true, source: true, rawStatus: true, comment: true, payload: true, createdAt: true } }),
    prisma.shipment.findMany({ where: { orderId }, orderBy: { bookedAt: 'asc' } }),
    prisma.vendorCreditEntry.findMany({ where: { refType: 'ORDER', refId: orderId }, orderBy: { seq: 'asc' }, select: { id: true, kind: true, amountPaisa: true, heldDeltaPaisa: true, note: true, createdAt: true } }),
  ])
  const live = shipments.filter(s => !s.cancelledAt).at(-1) ?? null
  const refunded = entries.some(e => e.kind === 'REFUND')
  return {
    order: { ...order, items: order.items.map(i => ({ id: i.id, productId: i.productId, name: i.variantTitle ? `${i.name} (${i.variantTitle})` : i.name, quantity: i.quantity, price: i.price })) },
    vendorOrder: { ...vo, commissionDetail: vo.commissionDetail },
    shop, vendor,
    timeline: logs.filter(l => l.rawStatus !== 'ledger_refused').map(l => ({ id: l.id, source: l.source, rawStatus: l.rawStatus, comment: l.comment, createdAt: l.createdAt })),
    ledgerRefused: logs.filter(l => l.rawStatus === 'ledger_refused').map(l => ({ id: l.id, createdAt: l.createdAt, payload: l.payload })),
    shipments: shipments.map(s => ({
      id: s.id, provider: s.provider, carrierKey: s.carrierKey, carrierName: s.carrierName, trackingId: s.trackingId, evidence: s.evidence,
      bookedAt: s.bookedAt, cancelledAt: s.cancelledAt, lastEventAt: s.lastEventAt, codAmount: s.codAmount, codMismatch: s.codMismatch,
    })),
    // Courier events (webhook posts and polls, confirmed or not) are stored from Task 23.
    courierEvents: [] as { id: string; at: Date; status: string; confirmed: boolean; applied: boolean }[],
    entries,
    actions: allowedActions({ stage: vo.stage as Stage, settlement: vo.settlement, late: vo.late, reviewReason: vo.reviewReason }, live, refunded),
  }
}

/**
 * An admin decision on a vendor order. A note is required: it goes to admin_note, never to the
 * timeline, whose row has fixed wording. `refund` gives a charged commission back (REFUND);
 * `admin-late-delivered` moves LATE_CHARGE and is refused with the shortfall when the balance
 * cannot cover it (the order stays on its list).
 */
export async function actAsAdmin(orderId: string, action: AdminOrderAction, rawNote: unknown, adminId: string, fault?: string):
  Promise<{ ok: true; stage: string } | { ok: false; status: number; error: string }> {
  const note = cleanNote(rawNote)
  if (!note) return { ok: false, status: 400, error: 'Write a note: it stays private to Bala Pasa.' }
  const vo = await prisma.vendorOrder.findUnique({ where: { orderId }, select: { vendorId: true, shopId: true, commissionPaisa: true, settlement: true, stage: true } })
  if (!vo) return { ok: false, status: 404, error: 'Order not found' }

  if (action === 'refund') return refundCommission(orderId, note, adminId)

  if (action === 'admin-late-delivered' && vo.commissionPaisa > 0) {
    const a = await prisma.vendorCreditAccount.findUnique({ where: { vendorId: vo.vendorId }, select: { balancePaisa: true, heldPaisa: true } })
    const room = a ? a.balancePaisa - a.heldPaisa : 0
    if (room < vo.commissionPaisa) {
      return { ok: false, status: 409, error: `The vendor's balance is ${rs(vo.commissionPaisa - room)} short of this charge of ${rs(vo.commissionPaisa)}. Ask the vendor to top up, then confirm again.` }
    }
  }
  const r = await actOnVendorOrder(orderId, action as Action, { actor: 'admin', profileId: adminId, note, fault: action === 'admin-returned' ? (fault ?? 'UNKNOWN') : fault })
  return r.ok ? { ok: true, stage: r.stage } : { ok: false, status: r.status, error: r.error }
}

async function refundCommission(orderId: string, note: string, adminId: string): Promise<{ ok: true; stage: string } | { ok: false; status: number; error: string }> {
  const floorPaisa = await floorPaisaNow()
  const adminName = (await profileNames([adminId])).get(adminId) ?? 'admin'
  let crossed: string | null = null
  let stage = ''
  try {
    await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw<{ vendor_id: string; shop_id: string; settlement: string; stage: string; commission_paisa: number; admin_note: string | null }[]>`
        SELECT vendor_id, shop_id, settlement, stage, commission_paisa, admin_note FROM vendor_orders WHERE order_id = ${orderId} FOR UPDATE`
      const o = rows[0]
      if (!o) throw new Refusal('Order not found')
      stage = o.stage
      if (o.settlement !== 'CHARGED' || Number(o.commission_paisa) <= 0) throw new Refusal('Only a charged commission can be given back.')
      const r = await moveCredit(txDb(tx), {
        vendorId: o.vendor_id, shopId: o.shop_id, kind: 'REFUND', amountPaisa: Number(o.commission_paisa), floorPaisa,
        refType: 'ORDER', refId: orderId, actorId: adminId, note,
      })
      if (!r.ok) throw new Refusal(r.reason === 'duplicate' ? 'This commission was already given back.' : ledgerSentence(r.reason))
      crossed = r.crossed
      const line = `[${new Date().toISOString().slice(0, 16).replace('T', ' ')} ${adminName}] Commission given back. ${note}`
      await tx.vendorOrder.update({ where: { orderId }, data: { adminNote: o.admin_note ? `${o.admin_note}\n${line}` : line } })
    }, TX_OPTIONS)
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, status: e.message === 'Order not found' ? 404 : 409, error: e.message }
    throw e
  }
  if (crossed) rebuild()
  return { ok: true, stage }
}

// ── Reports ──────────────────────────────────────────────────────────────────

/** Nepal days as a half-open instant range. */
function rangeOf(from: string, to: string): { start: Date; end: Date } {
  const start = new Date(new Date(`${from}T00:00:00Z`).getTime() - (5 * 60 + 45) * 60_000)
  const end = new Date(new Date(`${addDays(to, 1)}T00:00:00Z`).getTime() - (5 * 60 + 45) * 60_000)
  return { start, end }
}

/** The selling income and the vendors' money between two Nepal days, and both reconciliations now. */
export async function sellingReport(from: string, to: string) {
  const { start, end } = rangeOf(from, to)
  const days = daysBetween(from, to)
  const [entries, holds, accounts, topups, withdrawals, reconciled, shopRows] = await Promise.all([
    prisma.vendorCreditEntry.findMany({
      where: { createdAt: { gte: start, lt: end }, kind: { in: ['COMMISSION_CHARGE', 'LATE_CHARGE', 'REFUND', 'SPONSORED_CHARGE', 'SPONSORED_REFUND'] } },
      select: { kind: true, amountPaisa: true, createdAt: true, shopId: true },
    }),
    prisma.vendorOrder.aggregate({ where: { settlement: { in: ['HELD', 'REVIEW'] } }, _sum: { commissionPaisa: true }, _count: true }),
    prisma.vendorCreditAccount.findMany({
      select: { vendorId: true, balancePaisa: true, heldPaisa: true, vendor: { select: { name: true, status: true, shops: { where: { status: 'ACTIVE', bannedAt: null }, select: { id: true } } } } },
    }),
    prisma.vendorTopUp.aggregate({ where: { status: 'APPROVED', decidedAt: { gte: start, lt: end } }, _sum: { approvedPaisa: true }, _count: true }),
    prisma.vendorWithdrawal.aggregate({ where: { status: 'PAID', decidedAt: { gte: start, lt: end } }, _sum: { amountPaisa: true }, _count: true }),
    reconcileAll(prismaDb),
    prisma.shop.findMany({ where: { vendor: { isPlatform: false } }, select: { id: true, name: true } }),
  ])
  const shopName = new Map(shopRows.map(s => [s.id, s.name]))
  const byDay = commissionByDay(entries, days)
  const months = new Map<string, { month: string; chargedPaisa: number; sponsoredPaisa: number }>()
  for (const d of byDay) {
    const m = months.get(d.day.slice(0, 7)) ?? { month: d.day.slice(0, 7), chargedPaisa: 0, sponsoredPaisa: 0 }
    m.chargedPaisa += d.chargedPaisa
    m.sponsoredPaisa += d.sponsoredPaisa
    months.set(m.month, m)
  }
  const apart = accounts.filter(a => a.vendor.status === 'SUSPENDED' || a.vendor.shops.length === 0)
  const vendorName = new Map(accounts.map(a => [a.vendorId, a.vendor.name]))
  const total = byDay.reduce((s, d) => ({ charged: s.charged + d.chargedPaisa, sponsored: s.sponsored + d.sponsoredPaisa }), { charged: 0, sponsored: 0 })
  return {
    from, to,
    income: { chargedPaisa: total.charged, sponsoredPaisa: total.sponsored },
    byDay, byMonth: [...months.values()],
    byShop: byShop(entries).map(s => ({ ...s, shopName: shopName.get(s.shopId) ?? 'No shop' })),
    holds: { paisa: holds._sum.commissionPaisa ?? 0, orders: holds._count },
    owed: {
      ...liabilities(accounts),
      apart: {
        ...liabilities(apart),
        vendors: apart.map(a => ({ vendorId: a.vendorId, name: a.vendor.name, balancePaisa: a.balancePaisa, why: a.vendor.status === 'SUSPENDED' ? 'suspended' : 'no active shop' }))
          .filter(a => a.balancePaisa !== 0),
      },
    },
    topups: { paisa: topups._sum.approvedPaisa ?? 0, count: topups._count },
    withdrawals: { paisa: withdrawals._sum.amountPaisa ?? 0, count: withdrawals._count },
    reconciliation: {
      at: new Date(),
      vendors: reconciled.length,
      failing: reconciled.filter(r => !r.ok).map(r => ({ vendorId: r.vendorId, name: vendorName.get(r.vendorId) ?? r.vendorId, problems: r.problems })),
    },
  }
}
