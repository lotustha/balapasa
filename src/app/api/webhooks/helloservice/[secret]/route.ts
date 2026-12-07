import { NextRequest } from 'next/server'
import crypto from 'crypto'
import { prisma } from '@/lib/prisma'
import { getHelloServiceConfig } from '@/lib/logistics-config'
import { hsnBulkStatus } from '@/lib/helloservice'
import { applyCarrierStatus, applyHsnStatus } from '@/lib/delivery/apply-status'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'

// Hello Service posts parcel events here. It signs nothing, so the URL carries the account's
// webhook secret ("Register webhook" in the Hello Service settings): a secret that matches no
// Hello Service account gets 404, and the one that matches says whose account to ask back.
//
//   parcel.status.updated  the post's own status is not trusted: bulk-status is asked for that
//                          tracking id and ITS answer is applied (applyHsnStatus).
//   parcel.comment.added   stored as a status-log comment.
//   anything else          200 (registering sends a test post that must get a 2xx).
//
// An unknown tracking id, a failed bulk-status call or a status not in the map answers 200 and
// changes nothing on the order (an unknown status is logged and flagged for staff). Applying is
// house orders only, as for Pick & Drop; a vendor shop's account is matched but applies nothing
// yet (the vendor-selling work does that, with the shop's own orders).

export const dynamic = 'force-dynamic'

const MIN_SECRET = 16

export async function POST(req: NextRequest, { params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params
  const account = await accountFor(secret)
  if (!account) return Response.json({ error: 'Not found' }, { status: 404 })

  let body: unknown = null
  try { body = JSON.parse(await req.text()) } catch { /* the setup test post may be anything */ }
  const o = obj(body)
  const parcel = obj(o.parcel)
  const trackingId = typeof parcel.tracking_id === 'string' ? parcel.tracking_id.trim() : ''
  const event = typeof o.event === 'string' ? o.event : ''

  if (!trackingId || (event !== 'parcel.status.updated' && event !== 'parcel.comment.added')) {
    return Response.json({ ok: true })
  }
  if (account.shopId !== null) {
    console.warn(`[webhooks/helloservice] ${event} for a vendor shop's account: not applied (vendor orders are applied by the vendor-selling work)`)
    return Response.json({ ok: true, applied: false })
  }

  try {
    const order = await prisma.order.findFirst({
      where:  { ...HOUSE_ORDER, carrierTrackingId: trackingId, shippingProvider: 'HELLOSERVICE' },
      select: { id: true },
    })
    if (!order) {
      console.warn(`[webhooks/helloservice] ${event}: no house order for tracking id ${trackingId}`)
      return Response.json({ ok: true, matched: false })
    }

    if (event === 'parcel.comment.added') {
      const text = typeof parcel.comment === 'string' ? parcel.comment.trim() : ''
      if (!text) return Response.json({ ok: true, matched: true, logged: false })
      const by = typeof parcel.commented_by === 'string' && parcel.commented_by.trim() ? `${parcel.commented_by.trim()}: ` : ''
      const r = await applyCarrierStatus({ orderId: order.id, source: 'HELLOSERVICE', rawStatus: 'comment', stage: null, comment: `${by}${text}`.slice(0, 2000), payload: body })
      return Response.json({ ok: true, matched: true, logged: r.logged })
    }

    const cfg = await getHelloServiceConfig(null)
    if (!cfg.isActive) {
      console.warn('[webhooks/helloservice] status post while the house account is switched off: not applied')
      return Response.json({ ok: true, matched: true, applied: false })
    }
    const status = (await hsnBulkStatus(cfg, [trackingId]))[trackingId]
    if (!status) {
      console.warn(`[webhooks/helloservice] bulk-status gave no status for ${trackingId}: not applied`)
      return Response.json({ ok: true, matched: true, applied: false })
    }
    const r = await applyHsnStatus(order.id, status, body)
    console.log(`[webhooks/helloservice] order=${order.id} status=${status} advanced=${r.advanced ?? 'none'} flagged=${r.flagged} skipped=${r.skipped}`)
    return Response.json({ ok: true, matched: true, status, advanced: r.advanced, flagged: r.flagged, skipped: r.skipped })
  } catch (e) {
    // 200, so Hello Service does not retry a post that breaks us; the cron re-checks the order.
    console.error('[webhooks/helloservice] processing failed:', e instanceof Error ? e.message : e)
    return Response.json({ ok: false, error: 'processing failed' })
  }
}

/** The Hello Service account whose webhook secret is `secret` (shopId null = the house), or null. */
async function accountFor(secret: string): Promise<{ shopId: string | null } | null> {
  if (!secret || secret.length < MIN_SECRET) return null
  const [house, shops] = await Promise.all([
    prisma.logisticsSettings.findUnique({ where: { provider: 'HELLOSERVICE' }, select: { webhookSecret: true } }).catch(() => null),
    prisma.shopCourierAccount.findMany({ where: { provider: 'HELLOSERVICE', webhookSecret: { not: null } }, select: { shopId: true, webhookSecret: true } }).catch(() => []),
  ])
  if (same(secret, house?.webhookSecret)) return { shopId: null }
  const shop = shops.find(s => same(secret, s.webhookSecret))
  return shop ? { shopId: shop.shopId } : null
}

/** Constant time whatever the lengths (both sides hashed); a blank stored secret never matches. */
function same(given: string, stored: string | null | undefined): boolean {
  const s = stored?.trim()
  if (!s) return false
  const h = (v: string) => crypto.createHash('sha256').update(v, 'utf8').digest()
  return crypto.timingSafeEqual(h(given), h(s))
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
}
