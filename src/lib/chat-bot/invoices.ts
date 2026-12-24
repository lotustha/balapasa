// The PDF invoice on WhatsApp: each house order's customer gets it once, from the linked number, after
// the order is confirmed. Runs after the status messages in /api/cron/wa-order-updates.
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { waSendDocument } from '@/lib/wa-bot'
import { normaliseNepalMobile } from '@/lib/delivery/phone'
import { orderInvoicePdf } from '@/lib/print/order-documents'
import { invoiceCaption, invoiceFailure, lastDigits, waNumber, ORDER_UPDATE_SETTLE_MS } from './wa-rules'

const BATCH = 10
const RECENT_MS = 7 * 24 * 3600_000
/** What an order's invoice is sent for: confirmed, or already past it. */
const SENDABLE = Prisma.sql`('CONFIRMED', 'PROCESSING', 'SHIPPED')`

export type InvoiceCounts = { invoices: number; invoicesFailed: number }
type Row = { id: string; phone: string; buyerPhone: string | null }

/**
 * `since`: when the switch was turned on; older orders never get one. `until`: no send starts later.
 * The order is marked before the send, so nothing (a restart, a slow helper) can send it twice; the
 * mark is taken back only when the helper certainly sent nothing.
 */
export async function sendInvoices(
  now: Date, since: Date, until: number, optedOutNumbers: (numbers: string[]) => Promise<Set<string>>,
): Promise<InvoiceCounts> {
  const c: InvoiceCounts = { invoices: 0, invoicesFailed: 0 }
  if (Date.now() >= until) return c
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT id, phone, buyer_phone AS "buyerPhone"
    FROM orders
    WHERE shop_id IS NULL
      AND source <> 'POS'
      AND wa_invoice_at IS NULL
      AND status::text IN ${SENDABLE}
      AND created_at >= ${since}
      AND updated_at >= ${new Date(now.getTime() - RECENT_MS)}
      AND updated_at <= ${new Date(now.getTime() - ORDER_UPDATE_SETTLE_MS)}
    ORDER BY updated_at ASC
    LIMIT ${BATCH}
  `
  if (rows.length === 0) return c

  // Who ordered gets it: the buyer when the parcel goes to someone else.
  const numbers = new Map(rows.map((r) => [r.id, waNumber(normaliseNepalMobile(r.buyerPhone ?? r.phone))]))
  const optedOut = await optedOutNumbers([...new Set([...numbers.values()].filter((n): n is string => n !== null))])
  let got429 = 0
  for (const o of rows) {
    if (Date.now() >= until) break
    const number = numbers.get(o.id) ?? null
    try {
      if (!number || optedOut.has(number)) {
        await claim(o.id)
        continue
      }
      const invoice = await orderInvoicePdf(o.id)
      if (!invoice || !(await claim(o.id))) continue
      const r = await waSendDocument(`${number}@s.whatsapp.net`, {
        caption: invoiceCaption(invoice.number, invoice.total), fileName: invoice.fileName, data: invoice.pdf,
      })
      if (r.ok) {
        c.invoices++
        continue
      }
      c.invoicesFailed++
      const next = invoiceFailure(r.status, got429)
      if (r.status === 429) got429++
      console.warn('[wa-invoices] not sent', o.id, 'to', lastDigits(number), r.status, r.error, next)
      if (next !== 'keep') await prisma.$executeRaw`UPDATE orders SET wa_invoice_at = NULL WHERE id = ${o.id} AND shop_id IS NULL`
      if (next === 'stop') break
    } catch (e) {
      c.invoicesFailed++
      console.error('[wa-invoices] order failed', o.id, e instanceof Error ? e.message : e)
    }
  }
  console.log(`[wa-invoices] sent=${c.invoices} failed=${c.invoicesFailed}`)
  return c
}

/** Marks the order's invoice as handled; false when it was, or when the order was cancelled meanwhile. Raw SQL leaves updated_at alone. */
async function claim(id: string): Promise<boolean> {
  return (await prisma.$executeRaw`
    UPDATE orders SET wa_invoice_at = ${new Date()}
    WHERE id = ${id} AND shop_id IS NULL AND wa_invoice_at IS NULL AND status::text IN ${SENDABLE}
  `) > 0
}
