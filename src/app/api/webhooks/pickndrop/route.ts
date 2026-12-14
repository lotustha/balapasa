import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { processPndWebhookEvent } from '@/lib/pickndrop-webhook'
import { pndPayloadKinds, pndPayloadShape, readPndEvent, type PndEventRead } from '@/lib/pnd-webhook-payload'
import { webhookAccountShop } from '@/lib/delivery/pick-account'
import { checkPndWebhook, webhookHeaderNames } from '@/lib/pnd-webhook-auth'

// Pick & Drop pushes events here. Returns 200 even on "no match" so PnD
// doesn't retry forever for stale tracking numbers. A signature that is present
// but wrong is always 401. An unsigned post is accepted unless the admin has
// switched on "Require signed webhooks" (it is not known whether live PnD signs).
// A post is "signed" when it carries an HMAC of the body or the plain secret in one of the
// headers pnd-webhook-auth.ts lists. Every post records on the settings row whether it verified
// and the names of its non-standard headers (except a refused post while signing is required),
// so the owner can see how the secret arrives before turning the switch on.
//
// Accounts are per shop: the order is found by its tracking ID as before, and the post is
// checked against, and recorded on, that order's account (the house LogisticsSettings row for a
// house order or no match; a vendor shop's ShopCourierAccount otherwise). Applying the event
// stays house-only (processPndWebhookEvent), so a vendor order's post is checked and recorded
// but changes nothing yet.

export async function POST(req: NextRequest) {
  // Read raw body once — needed for HMAC validation.
  const raw = await req.text()

  const shopId = await accountShopFor(raw)
  const select = { webhookSecret: true, requireSignedWebhook: true }
  const row: { webhookSecret: string | null; requireSignedWebhook: boolean } | null = shopId === null
    ? await prisma.logisticsSettings.findUnique({ where: { provider: 'PICKNDROP' }, select }).catch(() => null)
    : await prisma.shopCourierAccount.findUnique({ where: { shopId_provider: { shopId, provider: 'PICKNDROP' } }, select }).catch(() => null)

  const secret = row?.webhookSecret?.trim() || null
  const check = checkPndWebhook(raw, name => req.headers.get(name), secret)

  let refusal: Response | null = null
  if (check.present && !secret) {
    console.warn('[webhooks/pickndrop] signature present but no webhookSecret configured')
    refusal = Response.json({ error: 'Webhook not configured' }, { status: 401 })
  } else if (check.present && !check.verified) {
    console.warn('[webhooks/pickndrop] invalid signature header=', check.header)
    refusal = Response.json({ error: 'Invalid signature' }, { status: 401 })
  } else if (!check.present && row?.requireSignedWebhook) {
    console.warn('[webhooks/pickndrop] unsigned post rejected (signed webhooks required)')
    refusal = Response.json({ error: 'Signature required' }, { status: 401 })
  } else if (!check.present) {
    console.warn('[webhooks/pickndrop] no signature header — accepting (signed webhooks not required)')
  }

  // Record what this post looked like: whether it verified, and the names (never the values) of
  // its non-standard headers, so the owner can see how the secret arrives. A post that fails the
  // check while signing is required is not recorded. Never blocks the reply.
  if (!(refusal && row?.requireSignedWebhook)) {
    const seen = { lastWebhookSigned: check.verified, lastWebhookHeader: webhookHeaderNames(req.headers.keys()) || null, lastWebhookAt: new Date() }
    if (shopId === null) {
      await prisma.logisticsSettings.updateMany({ where: { provider: 'PICKNDROP' }, data: seen }).catch(() => null)
    } else {
      await prisma.shopCourierAccount.updateMany({ where: { shopId, provider: 'PICKNDROP' }, data: seen }).catch(() => null)
    }
  }
  if (refusal) return refusal

  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    console.warn(`[webhooks/pickndrop] body is not JSON (content-type=${req.headers.get('content-type') ?? 'none'}, ${raw.length} bytes)`)
    return Response.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  // The documented flat body, or the same wrapped or renamed (pnd-webhook-payload.ts). A body
  // that still cannot be read is logged by its key names only, so its shape can be seen.
  const event: PndEventRead | null = readPndEvent(body)
  if (!event) {
    console.warn(`[webhooks/pickndrop] no order id or status in body; keys: ${pndPayloadShape(body)}; kinds: ${pndPayloadKinds(body) || 'none'}`)
    return Response.json({ error: 'Missing tracking_number or status' }, { status: 400 })
  }

  try {
    const result = await processPndWebhookEvent(event)
    if (!result.matched) {
      // 200 + matched:false so PnD logs it as delivered (no retries).
      console.warn(`[webhooks/pickndrop] no order for ids=${event.ids.join(',')}`)
    } else {
      console.log(`[webhooks/pickndrop] processed orderId=${result.orderId} status=${event.status} advanced=${result.advanced ?? 'none'} notif=${result.notifications.join(',') || 'none'}`)
    }
    return Response.json({ ok: true, ...result })
  } catch (e) {
    console.error('[webhooks/pickndrop] processing failed:', e)
    // Still return 200 so PnD doesn't endlessly retry a payload that breaks us;
    // the audit row would already be inside processPndWebhookEvent unless the
    // failure happened before persist. Logged for ops.
    return Response.json({ ok: false, error: String(e) }, { status: 200 })
  }
}

// Whose account checks this post: the shop of the order carrying its tracking ID, matched as
// processPndWebhookEvent matches it, or null (the house account) for a house order, no match, or
// a body that does not parse (the JSON check below then answers as before).
async function accountShopFor(raw: string): Promise<string | null> {
  let ids: string[] = []
  try {
    ids = readPndEvent(JSON.parse(raw))?.ids ?? []
  } catch {
    return null
  }
  if (ids.length === 0) return null
  try {
    // any-order: reads only the shop, to pick whose secret checks the signature
    const orders = await prisma.order.findMany({
      where: { OR: ids.flatMap(tn => [{ pndOrderId: tn }, { pathaoOrderId: tn }, { carrierTrackingId: tn }, { id: tn }]) },
      select: { shopId: true },
      take: 5,
    })
    return webhookAccountShop(orders)
  } catch {
    return null
  }
}
