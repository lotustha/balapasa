import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getHelloServiceConfig } from '@/lib/logistics-config'
import { hsnBulkStatus } from '@/lib/helloservice'
import { applyHsnStatus } from '@/lib/delivery/apply-status'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'

// Reading headers/query forces dynamic anyway; cheap insurance against caching.
export const dynamic = 'force-dynamic'

// POST (or GET, for easy curl) /api/cron/delivery-status
// Re-checks booked house orders the partners have said nothing about for 6 hours (spec 3.6):
// a carrier tracking id, status CONFIRMED / PROCESSING / SHIPPED, shipped with Pick & Drop or
// Hello Service, no status log in the last 6 hours. Hello Service is asked with bulk-status, 50
// ids a call, and the answer applied through the same code the webhook uses.
//
// Pick & Drop is counted but not polled yet: the strings its get_order_details answers are
// unknown (the only sample is an invented fixture) and no real answer has been captured to map
// from, so a polled status could only be guessed. Pathao is never polled.
//
// Auth mirrors the other crons: CRON_SECRET in process.env, via `Authorization: Bearer <secret>`
// or `?token=<secret>`.

const QUIET_MS = 6 * 60 * 60 * 1000
const BATCH = 50
const MAX_ORDERS = 500

function authorize(req: NextRequest): Response | null {
  const secret = process.env.CRON_SECRET
  if (!secret) return Response.json({ error: 'CRON_SECRET not configured' }, { status: 500 })
  const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  const token = req.nextUrl.searchParams.get('token')
  if (bearer !== secret && token !== secret) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return null
}

/** `house` is HOUSE_ORDER: only the platform's own orders are re-checked. */
async function run(house: typeof HOUSE_ORDER) {
  // any-order: `house` is HOUSE_ORDER, passed in by both handlers
  const candidates = await prisma.order.findMany({
    where: {
      ...house,
      carrierTrackingId: { not: null },
      status:            { in: ['CONFIRMED', 'PROCESSING', 'SHIPPED'] },
      shippingProvider:  { in: ['PICKNDROP', 'HELLOSERVICE'] },
    },
    select:  { id: true, carrierTrackingId: true, shippingProvider: true },
    orderBy: { updatedAt: 'asc' },
    take:    MAX_ORDERS,
  })
  // any-order: only ids of the house orders found above
  const recent = candidates.length === 0 ? [] : await prisma.orderStatusLog.findMany({
    where:    { orderId: { in: candidates.map(o => o.id) }, createdAt: { gte: new Date(Date.now() - QUIET_MS) } },
    select:   { orderId: true },
    distinct: ['orderId'],
  })
  const fresh = new Set(recent.map(r => r.orderId))
  const due = candidates.filter(o => !fresh.has(o.id))
  const hsn = due.filter(o => o.shippingProvider === 'HELLOSERVICE')

  const out = {
    candidates: candidates.length,
    due:        due.length,
    helloService: { asked: 0, changed: 0, flagged: 0, logged: 0, unchanged: 0, noStatus: 0, errors: [] as string[] },
    pickndrop:    { due: due.length - hsn.length, polled: false },
  }

  if (hsn.length > 0) {
    const cfg = await getHelloServiceConfig(null)
    if (!cfg.isActive) {
      out.helloService.errors.push('the house Hello Service account is switched off')
    } else {
      for (let i = 0; i < hsn.length; i += BATCH) {
        const batch = hsn.slice(i, i + BATCH)
        let statuses: Record<string, string | null>
        try {
          statuses = await hsnBulkStatus(cfg, batch.map(o => o.carrierTrackingId as string))
        } catch (e) {
          out.helloService.errors.push(e instanceof Error ? e.message : String(e))
          continue
        }
        out.helloService.asked += batch.length
        for (const o of batch) {
          const status = statuses[o.carrierTrackingId as string]
          if (!status) { out.helloService.noStatus++; continue }
          try {
            const r = await applyHsnStatus(o.id, status, { source: 'cron', tracking_id: o.carrierTrackingId, status })
            if (r.changed) out.helloService.changed++
            if (r.flagged) out.helloService.flagged++
            if (r.logged) out.helloService.logged++
            if (r.skipped) out.helloService.unchanged++
          } catch (e) {
            out.helloService.errors.push(`order ${o.id}: ${e instanceof Error ? e.message : String(e)}`)
          }
        }
      }
    }
  }
  console.log(`[cron/delivery-status] ${JSON.stringify(out)}`)
  return out
}

export async function POST(req: NextRequest) {
  const denied = authorize(req)
  if (denied) return denied
  return Response.json({ ok: true, ...(await run(HOUSE_ORDER)) })
}

export async function GET(req: NextRequest) {
  const denied = authorize(req)
  if (denied) return denied
  return Response.json({ ok: true, ...(await run(HOUSE_ORDER)) })
}
