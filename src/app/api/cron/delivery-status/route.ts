import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getHelloServiceConfig, getPicknDropConfig } from '@/lib/logistics-config'
import { hsnBulkStatus } from '@/lib/helloservice'
import { getPndOrderDetails } from '@/lib/pickndrop'
import { pndPolledCurrentStatus } from '@/lib/tracking-map'
import { applyHsnStatus, applyPndPolledStatus } from '@/lib/delivery/apply-status'
import { currentPndParcelId, parseCarrierAmount, pndParcelId } from '@/lib/delivery/cod-match'
import { storeCarrierCod } from '@/lib/delivery/read-carrier-cod'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'
import { pickPollBatch, pollOrder } from '@/lib/delivery/poll-rotation'

// Reading headers/query forces dynamic anyway; cheap insurance against caching.
export const dynamic = 'force-dynamic'

// POST (or GET, for easy curl) /api/cron/delivery-status
// Re-checks booked house orders the partners have said nothing about for 6 hours (spec 3.6):
// a carrier tracking id, status CONFIRMED / PROCESSING / SHIPPED, shipped with Pick & Drop or
// Hello Service, no status log in the last 6 hours. Hello Service is asked with bulk-status, 50
// ids a call, and the answer applied through the same code the webhook uses.
//
// Pick & Drop has no bulk call: get_order_details is asked one order at a time (at most PND_MAX
// a run). Turn order is pollOrder (src/lib/delivery/poll-rotation.ts): never asked first, then
// the longest since asked (orders.carrier_polled_at, written before each ask with raw SQL so
// updatedAt does not move), then the least recently updated. A parcel stuck on a word the
// cron skips writes nothing else, so without that stamp it would sort first on every run and
// starve the orders behind it. Hello Service orders are stamped per bulk batch the same way, so
// the MAX_ORDERS window rotates too. Its `data.status` (or, when empty, the latest
// `data.status_logs[]` entry) is read with mapPndPolledStatus, the dashboard words of
// docs/reference/pickndrop-api/get-order-details-*.md and the live account, and applied through
// applyCarrierStatus. A word not in that map is logged to the console and changes nothing.
// Pathao is never polled.
//
// Auth mirrors the other crons: CRON_SECRET in process.env, via `Authorization: Bearer <secret>`
// or `?token=<secret>`.

const QUIET_MS = 6 * 60 * 60 * 1000
const BATCH = 50
const MAX_ORDERS = 500
/** Pick & Drop calls a run makes at most (one call per order). */
const PND_MAX = 50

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

/**
 * Records that the cron asked about these orders now. Raw SQL so updatedAt is left alone. A
 * failed stamp is logged and the run goes on: it only affects the turn order of later runs.
 */
async function markPolled(ids: string[]): Promise<void> {
  if (ids.length === 0) return
  try {
    // any-order: ids are house orders from run()'s candidate query
    await prisma.$executeRaw`UPDATE orders SET carrier_polled_at = ${new Date()} WHERE id = ANY(${ids}::text[])`
  } catch (e) {
    console.warn('[cron/delivery-status] could not stamp carrier_polled_at:', String(e))
  }
}

/** `house` is HOUSE_ORDER: only the platform's own orders are re-checked. */
async function run(house: typeof HOUSE_ORDER) {
  // any-order: `house` is HOUSE_ORDER, passed in by both handlers
  const candidates = await prisma.order.findMany({
    where: {
      ...house,
      // A Pick & Drop parcel booked before carrierTrackingId existed (or by the old booking
      // form) has its id in pndOrderId only: it is re-checked too.
      OR: [{ carrierTrackingId: { not: null } }, { shippingProvider: 'PICKNDROP', pndOrderId: { not: null } }],
      status:            { in: ['CONFIRMED', 'PROCESSING', 'SHIPPED'] },
      shippingProvider:  { in: ['PICKNDROP', 'HELLOSERVICE'] },
    },
    select:  { id: true, paymentMethod: true, carrierTrackingId: true, pndOrderId: true, pathaoOrderId: true, shippingProvider: true, carrierPolledAt: true, updatedAt: true },
    orderBy: [{ carrierPolledAt: { sort: 'asc', nulls: 'first' } }, { updatedAt: 'asc' }],
    take:    MAX_ORDERS,
  })
  // any-order: only ids of the house orders found above
  const recent = candidates.length === 0 ? [] : await prisma.orderStatusLog.findMany({
    where:    { orderId: { in: candidates.map(o => o.id) }, createdAt: { gte: new Date(Date.now() - QUIET_MS) } },
    select:   { orderId: true },
    distinct: ['orderId'],
  })
  const fresh = new Set(recent.map(r => r.orderId))
  const due = pollOrder(candidates.filter(o => !fresh.has(o.id)))
  const hsn = due.filter(o => o.shippingProvider === 'HELLOSERVICE')
  const pnd = due.filter(o => o.shippingProvider === 'PICKNDROP')

  const out = {
    candidates: candidates.length,
    due:        due.length,
    helloService: { asked: 0, changed: 0, flagged: 0, logged: 0, unchanged: 0, noStatus: 0, errors: [] as string[] },
    pickndrop:    { due: pnd.length, asked: 0, changed: 0, flagged: 0, logged: 0, unchanged: 0, unmapped: 0, noStatus: 0, errors: [] as string[] },
  }

  if (hsn.length > 0) {
    const cfg = await getHelloServiceConfig(null)
    if (!cfg.isActive) {
      out.helloService.errors.push('the house Hello Service account is switched off')
    } else {
      for (let i = 0; i < hsn.length; i += BATCH) {
        const batch = hsn.slice(i, i + BATCH)
        await markPolled(batch.map(o => o.id))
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

  if (pnd.length > 0) {
    const cfg = await getPicknDropConfig(null)
    if (!cfg.isActive) {
      out.pickndrop.errors.push('the house Pick & Drop account is switched off')
    } else {
      for (const o of pickPollBatch(pnd, PND_MAX)) {
        const trackingId = pndParcelId(o) as string
        // Stamped before asking, so a failed or skipped answer still moves the order back in line.
        await markPolled([o.id])
        out.pickndrop.asked++
        // null on any failure (HTTP error, bad JSON, no record): nothing to apply.
        const d = await getPndOrderDetails(trackingId, null)
        // The details are already in hand: remember a cash order's courier amount at no extra call
        // (raw SQL, updated_at untouched). Prepaid parcels collect nothing, so nothing is written,
        // and neither is a parcel a Manual or old Pathao booking has replaced (its status is still
        // polled as before; only the amount is not kept).
        try { if ((o.paymentMethod === 'COD' || o.paymentMethod === 'PARTIAL_COD') && currentPndParcelId(o) === trackingId) await storeCarrierCod(o.id, parseCarrierAmount(d?.cod_amount), trackingId) } catch (e) { console.warn('[cron/delivery-status] could not store carrier cod:', String(e)) }
        const status = pndPolledCurrentStatus(d)
        if (!status) { out.pickndrop.noStatus++; continue }
        const latest = Array.isArray(d?.status_logs) && d.status_logs.length ? d.status_logs[d.status_logs.length - 1] : null
        try {
          const r = await applyPndPolledStatus(o.id, status, { source: 'cron', tracking_id: trackingId, status, status_log: latest })
          if (r.changed) out.pickndrop.changed++
          if (r.flagged) out.pickndrop.flagged++
          if (r.logged) out.pickndrop.logged++
          if (r.skipped) out.pickndrop.unchanged++
          if (r.unmapped) out.pickndrop.unmapped++
        } catch (e) {
          out.pickndrop.errors.push(`order ${o.id}: ${e instanceof Error ? e.message : String(e)}`)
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
