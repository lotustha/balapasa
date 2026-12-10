import 'server-only'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { prismaDb } from '@/lib/pg-adapter'
import { sendLowCredit, sendShopsStopped, sendLedgerMismatch, sendWaitingForDecision } from '@/lib/vendor/emails'
import { applyDue } from './actions'
import { applyDueChanges, ownerEmails } from './admin'
import { getSellingSettings } from './settings'
import { warnDecision, reconcileDue, tickFresh, TICK_KEY, TICK_FRESH_MINUTES, RECONCILE_KEY } from './tick-rules'
import { reconcileAll as reconcileAllJs } from '../../../scripts/vendor/credit-sql.mjs'
import { settleModeBoundaries } from '@/lib/modes-settle'
import { recordSponsoredTick, type SponsoredTickResult } from './sponsored'

// The tick (POST /api/cron/vendor-selling, every few minutes from the server's cron). It applies
// every deadline through applyDue (each change through actOnVendorOrder with actor 'system', so
// a repeat or two ticks at once change nothing twice), applies rate and floor changes whose day
// has come, sends the credit notices once per fall, and once a Nepal day reconciles the ledger
// and mails the admin. It never changes a balance: the only writes to vendor_credit_accounts here
// are the two notice marks. It ends by stamping VENDOR_TICK_AT, which keeps checkout live.

type Db = { query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }
const reconcileAll = reconcileAllJs as unknown as (db: Db) => Promise<{ vendorId: string; ok: boolean; problems: string[] }[]>

const DAY_MS = 86_400_000
const WAITING_DAYS = 7
const REVIEW_TEXT: Record<string, string> = {
  RETURN_CLAIM: 'return claimed by the seller',
  COURIER_SILENT: 'no news from the courier',
  LATE_DELIVERED: 'delivered after it was settled',
  COURIER_MISMATCH: 'courier and order disagree',
}

export interface TickResult {
  acceptTimeouts: number; reminded: number; late: number; handoverTimeouts: number; manualClosed: number; silent: number
  changesApplied: number; warned: number; reconciled: boolean; problems: number; waiting: number
  /** Sponsored bookings: today's records written, ended bookings settled, the days given back. */
  sponsored?: SponsoredTickResult
}

const rebuild = () => { try { revalidatePath('/', 'layout') } catch { /* outside a request */ } }

async function readSetting(key: string): Promise<string | null> {
  const rows = await prisma.$queryRaw<{ value: string }[]>`SELECT value FROM app_settings WHERE key = ${key}`
  return rows[0]?.value ?? null
}

async function writeSetting(key: string, value: string): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO app_settings (key, value, updated_at) VALUES (${key}, ${value}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = ${value}, updated_at = NOW()`
}

async function mailOwners(vendorId: string, send: (to: string) => Promise<void>): Promise<void> {
  try {
    for (const to of (await ownerEmails([vendorId])).get(vendorId) ?? []) await send(to)
  } catch (e) {
    console.warn('[vendor-tick] mail failed (non-fatal):', e)
  }
}

/** Every open vendor order through applyDue, oldest deadline first. */
async function applyDeadlines(now: Date, out: TickResult): Promise<void> {
  const rows = await prisma.$queryRaw<{ order_id: string }[]>`
    SELECT order_id FROM vendor_orders WHERE stage IN ('NEW', 'ACCEPTED', 'PACKED', 'HANDED_OVER') ORDER BY accept_by, order_id`
  for (const { order_id } of rows) {
    try {
      const did = await applyDue(order_id, now)
      if (did === 'accept-timeout') out.acceptTimeouts++
      else if (did === 'remind') out.reminded++
      else if (did === 'late') out.late++
      else if (did === 'handover-timeout') out.handoverTimeouts++
      else if (did === 'manual-close') out.manualClosed++
      else if (did === 'courier-silent') out.silent++
    } catch (e) {
      // One order that fails is due again next run; the others carry on.
      console.error(`[vendor-tick] order ${order_id} failed:`, e)
    }
  }
}

/** The low-credit mail and the "stopped taking orders" notice, once per fall, for vendors that sell. */
async function creditNotices(now: Date): Promise<number> {
  const settings = await getSellingSettings()
  const floorPaisa = settings.floorRs * 100
  const warnPaisa = settings.warnRs * 100
  // Back above the floor: the stop mark goes, so the next fall gets its notice. No mail.
  await prisma.$executeRaw`
    UPDATE vendor_credit_accounts SET stop_noticed_at = NULL
     WHERE stop_noticed_at IS NOT NULL AND balance_paisa - held_paisa > ${floorPaisa}`
  // Only a vendor with a shop that sells on the website: every seller has an account from the
  // setup, and a seller that sells only on Daraz must not be told its credit is low.
  const accounts = await prisma.$queryRaw<{ vendor_id: string; available: number; low_warned_at: Date | null; stop_noticed_at: Date | null; shops: string[] }[]>`
    SELECT a.vendor_id, (a.balance_paisa - a.held_paisa)::int AS available, a.low_warned_at, a.stop_noticed_at,
           ARRAY(SELECT s.name FROM shops s WHERE s.vendor_id = a.vendor_id AND s.selling_since IS NOT NULL AND s.status <> 'ARCHIVED' ORDER BY s.name) AS shops
      FROM vendor_credit_accounts a
      JOIN vendors v ON v.id = a.vendor_id
     WHERE NOT v.is_platform AND v.status = 'ACTIVE'
       AND EXISTS (SELECT 1 FROM shops s WHERE s.vendor_id = a.vendor_id AND s.selling_since IS NOT NULL AND s.status <> 'ARCHIVED')`
  let sent = 0
  for (const a of accounts) {
    const available = Number(a.available)
    const d = warnDecision({ availablePaisa: available, lowWarnedAt: a.low_warned_at, stopNoticedAt: a.stop_noticed_at }, { floorPaisa, warnPaisa })
    if (d === 'warn') {
      const n = await prisma.$executeRaw`
        UPDATE vendor_credit_accounts SET low_warned_at = ${now}
         WHERE vendor_id = ${a.vendor_id} AND low_warned_at IS NULL AND balance_paisa - held_paisa < ${warnPaisa}`
      if (n > 0) { sent++; await mailOwners(a.vendor_id, to => sendLowCredit(to, { availablePaisa: available, floorPaisa })) }
    } else if (d === 'stop-notice') {
      const n = await prisma.$executeRaw`
        UPDATE vendor_credit_accounts SET stop_noticed_at = ${now}, low_warned_at = COALESCE(low_warned_at, ${now})
         WHERE vendor_id = ${a.vendor_id} AND stop_noticed_at IS NULL AND balance_paisa - held_paisa <= ${floorPaisa}`
      if (n > 0) { sent++; await mailOwners(a.vendor_id, to => sendShopsStopped(to, { shopNames: a.shops, floorPaisa })) }
    } else if (d === 'rearm') {
      await prisma.$executeRaw`
        UPDATE vendor_credit_accounts SET low_warned_at = NULL, stop_noticed_at = NULL
         WHERE vendor_id = ${a.vendor_id} AND balance_paisa - held_paisa >= ${warnPaisa}`
    }
  }
  return sent
}

/** Once a Nepal day: both reconciliations, and the orders that have waited a week for a decision. */
async function daily(now: Date, out: TickResult): Promise<void> {
  const last = await readSetting(RECONCILE_KEY)
  if (!reconcileDue(last, now)) return
  const results = await reconcileAll(prismaDb)
  const bad = results.filter(r => !r.ok)
  out.problems = bad.reduce((n, r) => n + r.problems.length, 0)
  if (bad.length) {
    const names = new Map((await prisma.vendor.findMany({ where: { id: { in: bad.map(b => b.vendorId) } }, select: { id: true, name: true } })).map(v => [v.id, v.name]))
    await sendLedgerMismatch({ vendors: bad.map(b => ({ name: names.get(b.vendorId) ?? b.vendorId, problems: b.problems })) })
  }
  const before = new Date(now.getTime() - WAITING_DAYS * DAY_MS)
  const waiting = await prisma.$queryRaw<{ order_code: string | null; order_id: string; review_reason: string; review_since: Date }[]>`
    SELECT o.order_code, vo.order_id, vo.review_reason, vo.review_since
      FROM vendor_orders vo
      JOIN orders o ON o.id = vo.order_id AND o.shop_id IS NOT NULL
     WHERE vo.review_reason IS NOT NULL AND vo.review_since IS NOT NULL AND vo.review_since < ${before}
     ORDER BY vo.review_since`
  out.waiting = waiting.length
  if (waiting.length) {
    await sendWaitingForDecision({
      orders: waiting.map(w => ({
        orderCode: w.order_code ?? w.order_id.slice(0, 8).toUpperCase(),
        days: Math.floor((now.getTime() - w.review_since.getTime()) / DAY_MS),
        reason: REVIEW_TEXT[w.review_reason] ?? w.review_reason,
      })),
    })
  }
  const nepal = new Date(now.getTime() + (5 * 60 + 45) * 60_000).toISOString().slice(0, 10)
  await writeSetting(RECONCILE_KEY, nepal)
  out.reconciled = true
}

/**
 * One run. The deadlines come first and must be read, or the run throws and the stamp is not
 * written; the other parts log their failure and the run carries on. Deleting the
 * VENDOR_RECONCILED_DAY row makes the next run do the daily part again.
 */
export async function runTick(now: Date = new Date()): Promise<TickResult> {
  const out: TickResult = {
    acceptTimeouts: 0, reminded: 0, late: 0, handoverTimeouts: 0, manualClosed: 0, silent: 0,
    changesApplied: 0, warned: 0, reconciled: false, problems: 0, waiting: 0,
  }
  const previous = await readSetting(TICK_KEY)

  await applyDeadlines(now, out)
  try { out.changesApplied = await applyDueChanges(now) } catch (e) { console.error('[vendor-tick] changes failed:', e) }
  try { out.warned = await creditNotices(now) } catch (e) { console.error('[vendor-tick] credit notices failed:', e) }
  try { await daily(now, out) } catch (e) { console.error('[vendor-tick] daily part failed:', e) }
  // What each running booking could show, the days of ended bookings given back, and a rebuild on
  // the first run of a Nepal day (bookings start and end there) or a new hour while turns are taken.
  try {
    out.sponsored = await recordSponsoredTick(now, previous)
    if (out.sponsored.rebuild) rebuild()
  } catch (e) { console.error('[vendor-tick] sponsored part failed:', e) }

  await writeSetting(TICK_KEY, now.toISOString())
  // Pages cached while checkout was not live have no buy buttons.
  if (!tickFresh(previous, now, TICK_FRESH_MINUTES)) rebuild()
  // A boundary that has passed (a shop's holiday, its order cutoff, the end of a maintenance, the
  // site's own): the storefront is rebuilt, so no visitor has to be the one who settles it. Never throws.
  await settleModeBoundaries(now)
  console.log(`[vendor-tick] ${JSON.stringify(out)}`)
  return out
}

