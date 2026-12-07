import { NextRequest } from 'next/server'
import crypto from 'crypto'
import { prisma } from '@/lib/prisma'
import { processPndWebhookEvent, type PndWebhookEvent } from '@/lib/pickndrop-webhook'
import { webhookAccountShop } from '@/lib/delivery/pick-account'

// Pick & Drop pushes events here. Returns 200 even on "no match" so PnD
// doesn't retry forever for stale tracking numbers. A signature that is present
// but wrong is always 401. An unsigned post is accepted unless the admin has
// switched on "Require signed webhooks" (it is not known whether live PnD signs).
// Every post records on the settings row whether it was signed and with which
// header, so the owner can see a signed post arrive before turning the switch on.
//
// Accounts are per shop: the order is found by its tracking ID as before, and the post is
// checked against, and recorded on, that order's account (the house LogisticsSettings row for a
// house order or no match; a vendor shop's ShopCourierAccount otherwise). Applying the event
// stays house-only (processPndWebhookEvent), so a vendor order's post is checked and recorded
// but changes nothing yet.

const SIGNATURE_HEADERS = ['x-webhook-signature', 'x-pickndrop-signature', 'x-signature'] as const

export async function POST(req: NextRequest) {
  // Read raw body once — needed for HMAC validation.
  const raw = await req.text()

  let signature: string | null = null
  let header: string | null = null
  for (const name of SIGNATURE_HEADERS) {
    const v = req.headers.get(name)
    if (v) { signature = v; header = name; break }
  }

  const shopId = await accountShopFor(raw)
  const seen = { lastWebhookSigned: signature !== null, lastWebhookHeader: header, lastWebhookAt: new Date() }
  const select = { webhookSecret: true, requireSignedWebhook: true }
  let row: { webhookSecret: string | null; requireSignedWebhook: boolean } | null

  if (shopId === null) {
    row = await prisma.logisticsSettings.findUnique({ where: { provider: 'PICKNDROP' }, select }).catch(() => null)
    // Record what this post looked like, whatever we decide next. Never blocks the reply.
    await prisma.logisticsSettings.updateMany({ where: { provider: 'PICKNDROP' }, data: seen }).catch(() => null)
  } else {
    const where = { shopId_provider: { shopId, provider: 'PICKNDROP' } }
    row = await prisma.shopCourierAccount.findUnique({ where, select }).catch(() => null)
    await prisma.shopCourierAccount.updateMany({ where: { shopId, provider: 'PICKNDROP' }, data: seen }).catch(() => null)
  }

  if (signature) {
    const secret = row?.webhookSecret?.trim()
    if (!secret) {
      console.warn('[webhooks/pickndrop] signature present but no webhookSecret configured')
      return Response.json({ error: 'Webhook not configured' }, { status: 401 })
    }
    if (!verifySignature(raw, signature, secret)) {
      console.warn('[webhooks/pickndrop] invalid signature header=', header)
      return Response.json({ error: 'Invalid signature' }, { status: 401 })
    }
  } else if (row?.requireSignedWebhook) {
    console.warn('[webhooks/pickndrop] unsigned post rejected (signed webhooks required)')
    return Response.json({ error: 'Signature required' }, { status: 401 })
  } else {
    console.warn('[webhooks/pickndrop] no signature header — accepting (signed webhooks not required)')
  }

  let event: PndWebhookEvent
  try {
    event = JSON.parse(raw) as PndWebhookEvent
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  if (!event?.tracking_number || !event?.status) {
    return Response.json({ error: 'Missing tracking_number or status' }, { status: 400 })
  }

  try {
    const result = await processPndWebhookEvent(event)
    if (!result.matched) {
      // 200 + matched:false so PnD logs it as delivered (no retries).
      console.warn(`[webhooks/pickndrop] no order for tracking_number=${event.tracking_number}`)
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
  let tn = ''
  try {
    const v = (JSON.parse(raw) as { tracking_number?: unknown })?.tracking_number
    if (typeof v === 'string') tn = v.trim()
  } catch {
    return null
  }
  if (!tn) return null
  try {
    // any-order: reads only the shop, to pick whose secret checks the signature
    const orders = await prisma.order.findMany({
      where: { OR: [{ pndOrderId: tn }, { pathaoOrderId: tn }, { id: tn }] },
      select: { shopId: true },
      take: 5,
    })
    return webhookAccountShop(orders)
  } catch {
    return null
  }
}

// Constant-time comparison of an `sha256=<hex>` or raw-hex signature against
// HMAC-SHA256(raw, secret). Accepts both shapes so we're robust to PnD's
// formatting variations.
function verifySignature(raw: string, signature: string, secret: string): boolean {
  const cleaned = signature.startsWith('sha256=') ? signature.slice(7) : signature
  const expected = crypto.createHmac('sha256', secret).update(raw, 'utf8').digest('hex')
  if (cleaned.length !== expected.length) return false
  try {
    return crypto.timingSafeEqual(Buffer.from(cleaned, 'hex'), Buffer.from(expected, 'hex'))
  } catch {
    return false
  }
}
