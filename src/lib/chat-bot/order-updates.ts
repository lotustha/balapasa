// Order status messages on WhatsApp: each house order's customer is told about every status change,
// from the linked number, once. Run every minute by /api/cron/wa-order-updates.
import { prisma } from '@/lib/prisma'
import { getSettings } from '@/lib/appSettings'
import { waBotConfigured, waSendLinked } from '@/lib/wa-bot'
import { normaliseNepalMobile } from '@/lib/delivery/phone'
import { BOT_KEYS, parseBotSettings } from './settings'
import { siteUrl } from './senders'
import { sendInvoices, type InvoiceCounts } from './invoices'
import { ORDER_UPDATE_BATCH, ORDER_UPDATE_SETTLE_MS, orderUpdateAction, sendFailureAction, waNumber, lastDigits, type OrderUpdateRow } from './wa-rules'

/** Only orders whose status changed this recently are looked at. */
const RECENT_MS = 7 * 24 * 3600_000
/** No send starts after this long, so a run ends before the next minute's run begins. */
const START_BUDGET_MS = 45_000

export type OrderUpdateCounts = {
  /** Messages the helper accepted. */
  sent: number
  /** Orders marked as told without a message: a repeat PENDING, opted out, no valid number, no text, or refused by the helper (400). */
  recorded: number
  /** Orders left for a later run: not due yet, or not reached after a stop or the time budget. */
  waiting: number
  /** Sends that failed (left untold, except a 400) and orders that hit an error. */
  failed: number
}

type Row = OrderUpdateRow & { phone: string; buyerPhone: string | null }

const ZERO: OrderUpdateCounts = { sent: 0, recorded: 0, waiting: 0, failed: 0 }

// A run takes up to a minute (paced sends). Cron calls every minute, so a second call while one is
// still sending returns at once instead of sending the same orders again. One Node process assumed.
let running = false

export async function sendOrderUpdates(now: Date = new Date()): Promise<OrderUpdateCounts & Partial<InvoiceCounts>> {
  if (running) return { ...ZERO }
  running = true
  const until = Date.now() + START_BUDGET_MS
  try {
    const counts = await sweep(now)
    // After the status messages, so "your order is confirmed" arrives before its invoice.
    if (!waBotConfigured()) return counts
    const s = parseBotSettings(await getSettings(BOT_KEYS))
    if (!s.invoices || !s.invoicesSince) return counts
    return { ...counts, ...(await sendInvoices(now, s.invoicesSince, until, optedOutNumbers)) }
  } finally {
    running = false
  }
}

async function sweep(now: Date): Promise<OrderUpdateCounts> {
  // Helper not set up: nothing to send with, so not even the settings are read.
  if (!waBotConfigured()) return { ...ZERO }
  const s = parseBotSettings(await getSettings(BOT_KEYS))
  const since = s.orderUpdatesSince
  if (!s.orderUpdates || !since) return { ...ZERO }
  const started = Date.now()

  // The unpaid online-payment PENDING orders orderUpdateDue waits on are left out here, so a pile of
  // abandoned payments cannot fill every batch. An order changed in the last minute waits for the
  // next run, so PENDING -> CONFIRMED -> SHIPPED in quick succession gives one message.
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT id, order_code AS "orderCode", status::text AS status, total, tracking_url AS "trackingUrl",
           phone, buyer_phone AS "buyerPhone", wa_told_status AS "waToldStatus", created_at AS "createdAt",
           shop_id AS "shopId", payment_method::text AS "paymentMethod", payment_status::text AS "paymentStatus"
    FROM orders
    WHERE shop_id IS NULL
      AND created_at >= ${since}
      AND updated_at >= ${new Date(now.getTime() - RECENT_MS)}
      AND updated_at <= ${new Date(now.getTime() - ORDER_UPDATE_SETTLE_MS)}
      AND status::text IS DISTINCT FROM wa_told_status
      AND NOT (status = 'PENDING' AND wa_told_status IS NULL AND payment_method <> 'COD' AND payment_status = 'UNPAID')
    ORDER BY updated_at ASC
    LIMIT ${ORDER_UPDATE_BATCH}
  `
  if (rows.length === 0) return { ...ZERO }

  // The customer is who ordered: the buyer when the parcel goes to someone else, else the recipient.
  const numbers = new Map(rows.map((r) => [r.id, waNumber(normaliseNepalMobile(r.buyerPhone ?? r.phone))]))
  const optedOut = await optedOutNumbers([...new Set([...numbers.values()].filter((n): n is string => n !== null))])
  const site = await siteUrl()

  const c: OrderUpdateCounts = { ...ZERO }
  let stopped = false
  let got429 = 0
  for (const o of rows) {
    if (stopped || Date.now() - started >= START_BUDGET_MS) {
      stopped = true
      c.waiting++
      continue
    }
    const number = numbers.get(o.id) ?? null
    try {
      const a = orderUpdateAction(o, since, { optedOut: number !== null && optedOut.has(number), jid: number && `${number}@s.whatsapp.net` }, site)
      if (a.do === 'skip') {
        c.waiting++
      } else if (a.do === 'record') {
        await markTold(o, now)
        c.recorded++
      } else {
        const r = await waSendLinked(`${number}@s.whatsapp.net`, a.text)
        if (r.ok) {
          c.sent++
          await markSent(o)
        } else {
          c.failed++
          const next = sendFailureAction(r.status, got429)
          if (r.status === 429) got429++
          console.warn('[wa-order-updates] not sent', o.id, 'to', lastDigits(number ?? ''), r.status, next)
          if (next === 'record') await markTold(o, now)
          if (next === 'stop') stopped = true
        }
      }
    } catch (e) {
      c.failed++
      console.error('[wa-order-updates] order failed', o.id, e instanceof Error ? e.message : e)
    }
  }
  console.log(`[wa-order-updates] sent=${c.sent} recorded=${c.recorded} waiting=${c.waiting} failed=${c.failed}`)
  return c
}

/**
 * After a send: the status SENT is told, whatever the status is now, as long as no one else marked
 * the order meanwhile. A later different status then goes out next run, and a return to PENDING is
 * recorded, never "received" again. A failed write is tried once more; the order counts as sent either way.
 */
async function markSent(o: Row): Promise<void> {
  const write = () => prisma.$executeRaw`
    UPDATE orders SET wa_told_status = ${o.status}, wa_told_at = ${new Date()}
    WHERE id = ${o.id} AND shop_id IS NULL AND wa_told_status IS NOT DISTINCT FROM ${o.waToldStatus}::text
  `
  try {
    await write()
  } catch (e) {
    console.warn('[wa-order-updates] told not saved, trying again', o.id, e instanceof Error ? e.message : e)
    try {
      await write()
    } catch (e2) {
      console.error('[wa-order-updates] told not saved: the order may be messaged again', o.id, e2 instanceof Error ? e2.message : e2)
    }
  }
}

/**
 * Sets the order's status as told without a message, only while the status and the told status are still as read.
 * Raw SQL so updated_at is not touched. False when the row changed meanwhile.
 */
async function markTold(o: Row, at: Date): Promise<boolean> {
  const n = await prisma.$executeRaw`
    UPDATE orders SET wa_told_status = ${o.status}, wa_told_at = ${at}
    WHERE id = ${o.id} AND shop_id IS NULL AND status::text = ${o.status} AND wa_told_status IS NOT DISTINCT FROM ${o.waToldStatus}::text
  `
  return n > 0
}

/** Of these WhatsApp numbers (977 and the digits), the ones whose chat sent STOP. */
async function optedOutNumbers(numbers: string[]): Promise<Set<string>> {
  if (numbers.length === 0) return new Set()
  const local = numbers.map((n) => n.slice(3))
  const convs = await prisma.conversation.findMany({
    where: {
      platform: 'WHATSAPP',
      waOptOutAt: { not: null },
      OR: [{ customerId: { in: numbers } }, { customerPhone: { in: [...numbers, ...local] } }],
    },
    select: { customerId: true, customerPhone: true },
  })
  const out = new Set<string>()
  for (const cv of convs) {
    for (const v of [cv.customerId, cv.customerPhone]) {
      const d = (v ?? '').replace(/\D/g, '')
      const n = d.length === 10 ? `977${d}` : d
      if (numbers.includes(n)) out.add(n)
    }
  }
  return out
}
