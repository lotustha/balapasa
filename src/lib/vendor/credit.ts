// The vendor's money, as the vendor panel reads and asks for it: the credit account, its ledger in
// words, top-up requests, asking for unused credit back, the rate notices, and the one product
// write a seller has ("sold out on the website"). Every function takes the caller's VendorAccess
// first and builds its WHERE from it; null means "not yours, or not allowed" (the routes answer
// 404 / 403). The platform vendor has no credit: every function answers null for it before it
// reads anything, so "no account" is never read as "short" for the house shops.
//
// Credit itself moves only through moveCredit (the admin's approval, Task 14): nothing here
// changes vendor_credit_accounts or writes an entry.
import 'server-only'
import { createHash } from 'crypto'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { prismaDb } from '@/lib/pg-adapter'
import type { VendorAccess } from '@/lib/vendor/access'
import { getSellingSettings, getSellingTexts, loadRates } from '@/lib/vendor-orders/settings'
import { NOTICE_KEYS, SELLING_KEYS } from '@/lib/vendor-orders/selling-settings'
import { parseTopUp, parseWithdrawal, proofRefusal, withdrawalRefusal } from '@/lib/vendor/topup-rules'
import { savePrivate, removePrivate } from '@/lib/vendor/private-files'
import { sendTopUpWaiting, sendWithdrawalWaiting } from '@/lib/vendor/emails'
import { readAccount } from '../../../scripts/vendor/credit-sql.mjs'
import { level, formatRs } from '../../../scripts/vendor/credit-rules.mjs'
import { unsettledBookings } from '@/lib/vendor-orders/sponsored'

const PAGE_SIZE = 25
const OPEN_STAGES = ['NEW', 'ACCEPTED', 'PACKED', 'HANDED_OVER']
const NOTICE_DAYS = 14
const DAY_MS = 86_400_000

type Account = { balancePaisa: number; heldPaisa: number; lowWarnedAt: Date | null }
const readAccountTyped = readAccount as unknown as (db: typeof prismaDb, vendorId: string) => Promise<Account | null>
const levelOf = level as unknown as (a: { balancePaisa: number; heldPaisa: number }, l: { floorPaisa: number; warnPaisa: number }) => 'ok' | 'low' | 'stopped'
const rs = formatRs as unknown as (paisa: number) => string

const noCredit = (access: VendorAccess) => access.isPlatform

export type CreditLevel = 'ok' | 'low' | 'stopped'
export interface CreditSummary {
  balancePaisa: number; heldPaisa: number; availablePaisa: number; floorPaisa: number; level: CreditLevel
  rates: { defaultBps: number; vendorBps: number | null; categories: { name: string; bps: number }[] }
}

/** The vendor's account (zeros when it has none yet), the floor, the level, and the rates that apply. */
export async function getCredit(access: VendorAccess): Promise<CreditSummary | null> {
  if (noCredit(access) || !access.can('credit.view')) return null
  const [settings, account, rates, categories] = await Promise.all([
    getSellingSettings(),
    readAccountTyped(prismaDb, access.vendorId),
    loadRates(access.vendorId),
    prisma.$queryRaw<{ name: string; bps: number }[]>`
      SELECT c.name, cc.bps::int AS bps FROM category_commissions cc JOIN categories c ON c.id = cc.category_id ORDER BY c.name`,
  ])
  const a = account ?? { balancePaisa: 0, heldPaisa: 0 }
  const floorPaisa = settings.floorRs * 100
  return {
    balancePaisa: a.balancePaisa, heldPaisa: a.heldPaisa, availablePaisa: a.balancePaisa - a.heldPaisa, floorPaisa,
    level: levelOf(a, { floorPaisa, warnPaisa: settings.warnRs * 100 }),
    rates: { defaultBps: rates.defaultBps, vendorBps: rates.vendorBps, categories: categories.map(c => ({ name: c.name, bps: Number(c.bps) })) },
  }
}

/**
 * The low-credit banner, for owners (with the figure) and for managers (without it). Null for the
 * platform vendor, for packers, and while credit is above the warn level. A seller with no account
 * is short, never "fine".
 */
export async function creditBanner(access: VendorAccess): Promise<{ level: 'low' | 'stopped'; availablePaisa?: number } | null> {
  if (noCredit(access)) return null
  const owner = access.can('credit.view')
  if (!owner && !access.can('money.view')) return null
  // "Top up to keep taking orders" means nothing to a seller that does not sell on the website:
  // with no selling shop there is no banner (the selling setup names the credit it needs).
  const selling = await prisma.shop.count({ where: { vendorId: access.vendorId, sellingSince: { not: null }, status: { not: 'ARCHIVED' } } })
  if (selling === 0) return null
  const [settings, account] = await Promise.all([getSellingSettings(), readAccountTyped(prismaDb, access.vendorId)])
  const a = account ?? { balancePaisa: 0, heldPaisa: 0 }
  const l = levelOf(a, { floorPaisa: settings.floorRs * 100, warnPaisa: settings.warnRs * 100 })
  if (l === 'ok') return null
  return owner ? { level: l, availablePaisa: a.balancePaisa - a.heldPaisa } : { level: l }
}

export interface CreditEntryRow {
  seq: string; kind: string; text: string; createdAt: Date
  balanceDeltaPaisa: number; heldDeltaPaisa: number; availableDeltaPaisa: number
  balanceAfterPaisa: number; heldAfterPaisa: number; availableAfterPaisa: number
  orderCode: string | null
}

const KIND_WORDS: Record<string, string> = {
  TOPUP: 'Top-up approved',
  COMMISSION_HOLD: 'Commission held',
  COMMISSION_CHARGE: 'Commission charged',
  HOLD_RELEASE: 'Commission released',
  REFUND: 'Commission refunded',
  ADJUSTMENT: 'Correction by Bala Pasa',
  SPONSORED_CHARGE: 'Advertisement bought',
  SPONSORED_REFUND: 'Advertisement refunded',
  WITHDRAWAL: 'Credit returned to you',
  LATE_CHARGE: 'Commission for a late delivery',
}

const signed = (paisa: number) => (paisa > 0 ? `+${rs(paisa)}` : rs(paisa))

/** "Commission held, order BPSGADG-K7Q4XM, -Rs 22.50 available". */
function entryText(kind: string, code: string | null, availableDelta: number, note: string | null): string {
  const parts = [KIND_WORDS[kind] ?? kind]
  if (code) parts.push(`order ${code}`)
  if (kind === 'ADJUSTMENT' && note) parts.push(note.slice(0, 200))
  parts.push(availableDelta === 0 ? 'available unchanged' : `${signed(availableDelta)} available`)
  return parts.join(', ')
}

/** The ledger, newest first, paged. */
export async function listEntries(access: VendorAccess, page = 1): Promise<{ entries: CreditEntryRow[]; total: number; page: number; totalPages: number } | null> {
  if (noCredit(access) || !access.can('credit.view')) return null
  const total = await prisma.vendorCreditEntry.count({ where: { vendorId: access.vendorId } })
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const p = Math.min(Math.max(1, Math.floor(page) || 1), totalPages)
  const rows = await prisma.$queryRaw<{
    seq: string; kind: string; amount_paisa: number; held_delta_paisa: number; balance_after_paisa: number; held_after_paisa: number
    created_at: Date; note: string | null; order_code: string | null
  }[]>`
    SELECT e.seq::text AS seq, e.kind, e.amount_paisa, e.held_delta_paisa, e.balance_after_paisa, e.held_after_paisa,
           e.created_at, e.note, o.order_code
      FROM vendor_credit_entries e
      LEFT JOIN orders o ON e.ref_type = 'ORDER' AND o.id = e.ref_id AND o.shop_id IS NOT NULL
     WHERE e.vendor_id = ${access.vendorId}
     ORDER BY e.seq DESC
     LIMIT ${PAGE_SIZE} OFFSET ${(p - 1) * PAGE_SIZE}`
  const entries = rows.map(r => {
    const balanceDelta = Number(r.amount_paisa)
    const heldDelta = Number(r.held_delta_paisa)
    const availableDelta = balanceDelta - heldDelta
    return {
      seq: r.seq, kind: r.kind, createdAt: r.created_at, orderCode: r.order_code,
      text: entryText(r.kind, r.order_code, availableDelta, r.note),
      balanceDeltaPaisa: balanceDelta, heldDeltaPaisa: heldDelta, availableDeltaPaisa: availableDelta,
      balanceAfterPaisa: Number(r.balance_after_paisa), heldAfterPaisa: Number(r.held_after_paisa),
      availableAfterPaisa: Number(r.balance_after_paisa) - Number(r.held_after_paisa),
    }
  })
  return { entries, total, page: p, totalPages }
}

// ── Top-ups ─────────────────────────────────────────────────────────────────

export interface TopUpRow {
  id: string; method: string; amountPaisa: number; approvedPaisa: number | null; reference: string; status: string
  createdAt: Date; decidedAt: Date | null; decisionNote: string | null; hasProof: boolean
}

const topUpSelect = {
  id: true, method: true, amountPaisa: true, approvedPaisa: true, reference: true, status: true,
  createdAt: true, decidedAt: true, decisionNote: true, proofFile: true,
} as const

function topUpRow(t: { id: string; method: string; amountPaisa: number; approvedPaisa: number | null; reference: string; status: string; createdAt: Date; decidedAt: Date | null; decisionNote: string | null; proofFile: string | null }): TopUpRow {
  const { proofFile, ...rest } = t
  return { ...rest, hasProof: Boolean(proofFile) }
}

export async function listTopUps(access: VendorAccess): Promise<TopUpRow[] | null> {
  if (noCredit(access) || !access.can('credit.view')) return null
  const rows = await prisma.vendorTopUp.findMany({ where: { vendorId: access.vendorId }, select: topUpSelect, orderBy: { createdAt: 'desc' }, take: 50 })
  return rows.map(topUpRow)
}

class TopUpRefused extends Error {}
const DUPLICATE_REFERENCE = 'You have already sent a top-up with this reference.'

/**
 * A top-up request: the form, the slip (stored privately, its SHA-256 kept), PENDING, and one mail
 * to the admin. A reference this vendor already used on a request that is not rejected or
 * cancelled is refused; the check and the insert run under one advisory lock per vendor, so two
 * submits at once cannot both pass. No account balance is needed.
 */
export async function submitTopUp(access: VendorAccess, input: unknown, file: { bytes: Buffer; type: string } | null): Promise<TopUpRow | { error: string } | null> {
  if (noCredit(access) || !access.can('credit.topup')) return null
  const settings = await getSellingSettings()
  const parsed = parseTopUp(input, settings.topupMinRs)
  if ('error' in parsed) return parsed
  const problem = proofRefusal(file ? { size: file.bytes.length, type: file.type } : null)
  if (problem || !file) return { error: problem ?? 'Attach a photo or PDF of the payment slip.' }

  const proofSha256 = createHash('sha256').update(file.bytes).digest('hex')
  const name = await savePrivate('vendor-topups', file.bytes, file.type)
  try {
    const row = await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))', `vendor-topup:${access.vendorId}`)
      const used = await tx.vendorTopUp.count({
        where: { vendorId: access.vendorId, referenceKey: parsed.referenceKey, status: { notIn: ['REJECTED', 'CANCELLED'] } },
      })
      if (used > 0) throw new TopUpRefused(DUPLICATE_REFERENCE)
      return tx.vendorTopUp.create({
        data: {
          vendorId: access.vendorId, method: parsed.method, amountPaisa: parsed.amountPaisa, reference: parsed.reference,
          referenceKey: parsed.referenceKey, proofFile: name, proofType: file.type, proofSha256, status: 'PENDING', submittedBy: access.profileId,
        },
        select: topUpSelect,
      })
    })
    void sendTopUpWaiting({ vendorName: access.vendorName, amountPaisa: parsed.amountPaisa })
    return topUpRow(row)
  } catch (e) {
    await removePrivate('vendor-topups', name)
    if (e instanceof TopUpRefused) return { error: e.message }
    throw e
  }
}

/**
 * The vendor withdraws a request that is still pending: one conditional statement, never a read
 * before it, so a Cancel that overlaps the admin's Approve cannot leave a credited top-up marked
 * cancelled (and its reference free to be submitted again).
 */
export async function cancelTopUp(access: VendorAccess, id: string): Promise<'cancelled' | 'already-decided' | null> {
  if (noCredit(access) || !access.can('credit.topup')) return null
  const now = new Date()
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE vendor_top_ups SET status = 'CANCELLED', decided_by = ${access.profileId}, decided_at = ${now}
     WHERE id = ${id} AND vendor_id = ${access.vendorId} AND status = 'PENDING'
    RETURNING id`
  if (rows.length > 0) return 'cancelled'
  const mine = await prisma.vendorTopUp.count({ where: { id, vendorId: access.vendorId } })
  return mine > 0 ? 'already-decided' : null
}

/** The proof file's stored name for this vendor's request, or null (missing, foreign, platform). */
export async function topUpProofName(access: VendorAccess, id: string): Promise<string | null> {
  if (noCredit(access) || !access.can('credit.view')) return null
  const row = await prisma.vendorTopUp.findFirst({ where: { id, vendorId: access.vendorId }, select: { proofFile: true } })
  return row?.proofFile ?? null
}

/** The admin's payment instructions and QR, with when they last changed, and the smallest top-up. */
export async function topUpInfo(): Promise<{ text: string; qrUrl: string | null; minRs: number; changedAt: Date | null }> {
  const [texts, settings] = await Promise.all([getSellingTexts(), getSellingSettings()])
  return { text: texts.topupText, qrUrl: texts.topupQr, minRs: settings.topupMinRs, changedAt: texts.topupChangedAt }
}

// ── Asking for unused credit back ───────────────────────────────────────────

export interface WithdrawalRow {
  id: string; amountPaisa: number; payTo: string; status: string; createdAt: Date; decidedAt: Date | null
  paymentReference: string | null; decisionNote: string | null
}
const withdrawalSelect = {
  id: true, amountPaisa: true, payTo: true, status: true, createdAt: true, decidedAt: true, paymentReference: true, decisionNote: true,
} as const

export async function listWithdrawals(access: VendorAccess): Promise<WithdrawalRow[] | null> {
  if (noCredit(access) || !access.can('credit.view')) return null
  return prisma.vendorWithdrawal.findMany({ where: { vendorId: access.vendorId }, select: withdrawalSelect, orderBy: { createdAt: 'desc' }, take: 50 })
}

class WithdrawalRefused extends Error {}

/**
 * An owner asks for unused credit back (a suspended or banned vendor's owner too: credit.view is
 * what they keep). Refused while an order is open or an advertisement is booked and not settled, and
 * while another request is pending; the amount is checked against the credit available now. Nothing
 * is held: the admin's payment moves the credit, guarded then.
 */
export async function requestWithdrawal(access: VendorAccess, input: unknown): Promise<WithdrawalRow | { error: string } | null> {
  if (noCredit(access) || !access.can('credit.view')) return null
  let amountPaisa = 0
  try {
    const row = await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))', `vendor-withdrawal:${access.vendorId}`)
      const openOrders = await tx.vendorOrder.count({ where: { vendorId: access.vendorId, stage: { in: OPEN_STAGES } } })
      // A booking not ended yet, or ended with its days not settled, may still give money back.
      const runningBookings = await unsettledBookings(access.vendorId)
      const refusal = withdrawalRefusal({ openOrders, runningBookings })
      if (refusal) throw new WithdrawalRefused(refusal)
      const pending = await tx.vendorWithdrawal.count({ where: { vendorId: access.vendorId, status: 'PENDING' } })
      if (pending > 0) throw new WithdrawalRefused('You already have a request waiting. Cancel it to ask for a different amount.')
      const account = await tx.vendorCreditAccount.findUnique({ where: { vendorId: access.vendorId }, select: { balancePaisa: true, heldPaisa: true } })
      const parsed = parseWithdrawal(input, account ? account.balancePaisa - account.heldPaisa : 0)
      if ('error' in parsed) throw new WithdrawalRefused(parsed.error)
      amountPaisa = parsed.amountPaisa
      return tx.vendorWithdrawal.create({
        data: { vendorId: access.vendorId, amountPaisa: parsed.amountPaisa, payTo: parsed.payTo, status: 'PENDING', requestedBy: access.profileId },
        select: withdrawalSelect,
      })
    })
    void sendWithdrawalWaiting({ vendorName: access.vendorName, amountPaisa })
    return row
  } catch (e) {
    if (e instanceof WithdrawalRefused) return { error: e.message }
    throw e
  }
}

/**
 * Whether asking for credit back would be refused right now (withdrawalRefusal's sentence), so the
 * page can disable the button before the owner fills the form. requestWithdrawal checks again.
 */
export async function withdrawalBlock(access: VendorAccess): Promise<string | null> {
  if (noCredit(access) || !access.can('credit.view')) return null
  const openOrders = await prisma.vendorOrder.count({ where: { vendorId: access.vendorId, stage: { in: OPEN_STAGES } } })
  // The same count requestWithdrawal checks: bookings not ended, or not settled yet.
  const runningBookings = await unsettledBookings(access.vendorId)
  return withdrawalRefusal({ openOrders, runningBookings })
}

/** One conditional statement, like cancelTopUp: never a read before it. */
export async function cancelWithdrawal(access: VendorAccess, id: string): Promise<'cancelled' | 'already-decided' | null> {
  if (noCredit(access) || !access.can('credit.view')) return null
  const now = new Date()
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE vendor_withdrawals SET status = 'CANCELLED', decided_by = ${access.profileId}, decided_at = ${now}
     WHERE id = ${id} AND vendor_id = ${access.vendorId} AND status = 'PENDING'
    RETURNING id`
  if (rows.length > 0) return 'cancelled'
  const mine = await prisma.vendorWithdrawal.count({ where: { id, vendorId: access.vendorId } })
  return mine > 0 ? 'already-decided' : null
}

// ── Rate notices ────────────────────────────────────────────────────────────

const pct = (bps: number) => `${Number((bps / 100).toFixed(2))}%`
const nepalDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Asia/Kathmandu' })
const rupeesText = (v: string | null) => (v != null && /^\d+$/.test(v) ? rs(Number(v) * 100) : null)

/**
 * Changes that affect this vendor, effective in the last 14 days or dated ahead: the default rate
 * (while the vendor has no override of its own), its own override, a category rate (for a
 * category it sells in, while it has no override), and the credit floor.
 */
export async function rateNotices(access: VendorAccess, now: Date): Promise<{ text: string; effectiveAt: Date }[]> {
  if (noCredit(access) || (!access.can('money.view') && !access.can('credit.view'))) return []
  const since = new Date(now.getTime() - NOTICE_DAYS * DAY_MS)
  const [vendor, rows] = await Promise.all([
    prisma.vendor.findUnique({ where: { id: access.vendorId }, select: { commissionBps: true } }),
    prisma.$queryRaw<{
      scope: string; scope_id: string | null; old_bps: number | null; new_bps: number | null; old_value: string | null; new_value: string | null
      effective_at: Date; category: string | null; sells: boolean
    }[]>`
      SELECT ch.scope, ch.scope_id, ch.old_bps, ch.new_bps, ch.old_value, ch.new_value, ch.effective_at, c.name AS category,
             (ch.scope = 'CATEGORY' AND EXISTS (
               SELECT 1 FROM products p JOIN shops s ON s.id = p.shop_id
                WHERE p.category_id = ch.scope_id AND s.vendor_id = ${access.vendorId})) AS sells
        FROM commission_changes ch
        LEFT JOIN categories c ON ch.scope = 'CATEGORY' AND c.id = ch.scope_id
       WHERE ch.effective_at >= ${since}
         AND (ch.scope IN ('DEFAULT', 'CATEGORY')
              OR (ch.scope = 'VENDOR' AND ch.scope_id = ${access.vendorId})
              OR (ch.scope = 'SETTING' AND ch.scope_id = ANY(${NOTICE_KEYS}::text[])))
       ORDER BY ch.effective_at DESC, ch.created_at DESC
       LIMIT 20`,
  ])
  const override = vendor?.commissionBps != null
  const out: { text: string; effectiveAt: Date }[] = []
  for (const r of rows) {
    const ahead = r.effective_at.getTime() > now.getTime()
    const verb = ahead ? 'changes' : 'changed'
    const on = `on ${nepalDate(r.effective_at)}`
    const oldBps = r.old_bps == null ? null : Number(r.old_bps)
    const newBps = r.new_bps == null ? null : Number(r.new_bps)
    let text: string | null = null
    const isDefault = r.scope === 'DEFAULT' || (r.scope === 'SETTING' && r.scope_id === SELLING_KEYS.commissionBps)
    if (isDefault && !override) {
      const from = oldBps ?? (rupeesOrBps(r.old_value))
      const to = newBps ?? (rupeesOrBps(r.new_value))
      if (to != null) text = from != null ? `Your commission rate ${verb} from ${pct(from)} to ${pct(to)} ${on}.` : `Your commission rate is ${pct(to)} from ${nepalDate(r.effective_at)}.`
    } else if (r.scope === 'VENDOR') {
      if (newBps == null && oldBps != null) text = `Your own commission rate of ${pct(oldBps)} ${ahead ? 'ends' : 'ended'} ${on}; the standard rates apply.`
      else if (newBps != null) text = oldBps != null ? `Your commission rate ${verb} from ${pct(oldBps)} to ${pct(newBps)} ${on}.` : `Your commission rate is ${pct(newBps)} from ${nepalDate(r.effective_at)}.`
    } else if (r.scope === 'CATEGORY' && r.sells && !override && r.category) {
      if (newBps == null && oldBps != null) text = `The commission rate for ${r.category} ${verb} from ${pct(oldBps)} to the standard rate ${on}.`
      else if (newBps != null) text = oldBps != null ? `The commission rate for ${r.category} ${verb} from ${pct(oldBps)} to ${pct(newBps)} ${on}.` : `The commission rate for ${r.category} is ${pct(newBps)} from ${nepalDate(r.effective_at)}.`
    } else if (r.scope === 'SETTING' && r.scope_id === SELLING_KEYS.floorRs) {
      const from = rupeesText(r.old_value)
      const to = rupeesText(r.new_value)
      if (to) text = from ? `The credit level at which shops stop taking orders ${verb} from ${from} to ${to} ${on}.` : `The credit level at which shops stop taking orders is ${to} from ${nepalDate(r.effective_at)}.`
    }
    if (text) out.push({ text, effectiveAt: r.effective_at })
  }
  return out
}

function rupeesOrBps(v: string | null): number | null {
  return v != null && /^\d+$/.test(v) ? Number(v) : null
}

// ── Sold out on the website ─────────────────────────────────────────────────

/**
 * The one write a vendor has on a product: "sold out on the website", for a product of a shop the
 * caller manages (siteorders.manage). Setting it also zeroes the stock of the product and its
 * variants in the same statement; the catalog copy keeps it at zero until it is cleared.
 */
export async function setSoldOutHere(access: VendorAccess, productId: string, soldOut: boolean): Promise<boolean | null> {
  if (noCredit(access)) return null
  const shops = access.shopsWith('siteorders.manage')
  if (!shops.length) return null
  const now = new Date()
  const rows = soldOut
    ? await prisma.$queryRaw<{ id: string }[]>`
        WITH p AS (
          UPDATE products SET sold_out_here_at = COALESCE(sold_out_here_at, ${now}), stock = 0, updated_at = ${now}
           WHERE id = ${productId} AND shop_id = ANY(${shops}::text[])
             AND shop_id IN (SELECT id FROM shops WHERE vendor_id = ${access.vendorId})
          RETURNING id
        ), v AS (
          UPDATE product_variants SET stock = 0 WHERE product_id IN (SELECT id FROM p) RETURNING id
        )
        SELECT id FROM p`
    : await prisma.$queryRaw<{ id: string }[]>`
        UPDATE products SET sold_out_here_at = NULL, updated_at = ${now}
         WHERE id = ${productId} AND shop_id = ANY(${shops}::text[])
           AND shop_id IN (SELECT id FROM shops WHERE vendor_id = ${access.vendorId})
        RETURNING id`
  if (rows.length === 0) return null
  try { revalidatePath('/', 'layout') } catch { /* outside a request */ }
  return true
}
