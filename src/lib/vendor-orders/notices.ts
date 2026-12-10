import 'server-only'
import { prisma } from '@/lib/prisma'
import { sendEmailLogged } from '@/lib/email'
import { render as renderEmail } from '@/lib/emails/registry'
import { getSiteSettings } from '@/lib/site-settings'
import { magicLinkUrl } from '@/lib/magic-link'
import {
  sendNewSiteOrderEmail, sendAcceptReminder, sendOrderTimedOut, sendOrderCancelledByBuyer, sendOrderReturned,
} from '@/lib/vendor/emails'
import { getSetting } from '@/lib/appSettings'
import { sendWhatsAppTemplate, sendWhatsAppText } from '@/lib/whatsapp'
import { sendShippingNotification } from '@/lib/notifications'
import { returnsLine } from './split'
import { unclaimedRecipients } from '@/lib/vendor/unclaimed'

// The mails of a placed seller package: one to the customer listing every seller package of the
// checkout, and one per shop to the members who manage its website orders. Each never throws.
// Never for a seller order: the staff WhatsApp alert, the admin new-order mail, the admin
// status mail or the push to every staff device (they carry the customer's details).

export interface NoticePackage {
  orderId: string
  orderCode: string | null
  shopId: string
  shopName: string
  packageNo: number
  packageCount: number
  items: { name: string; quantity: number; price: number }[]
  subtotal: number
  deliveryCharge: number
  total: number
}

/** The customer's mail for the seller packages of one checkout. */
export async function sendPackagesPlacedMail(i: {
  to: string
  name: string
  packages: NoticePackage[]
  magicLinkToken?: string | null
}): Promise<void> {
  if (!i.to || i.packages.length === 0) return
  try {
    const settings = await getSiteSettings()
    const base = settings.storeUrl.replace(/\/+$/, '')
    const { subject, html } = await renderEmail('vendor-packages-placed', {
      recipientName: i.name,
      packages: i.packages.map(p => ({
        packageNo: p.packageNo,
        packageCount: p.packageCount,
        shopName: p.shopName,
        orderCode: p.orderCode,
        items: p.items,
        subtotal: p.subtotal,
        deliveryCharge: p.deliveryCharge,
        total: p.total,
        returnsLine: returnsLine(p.shopName),
      })),
      trackUrl: `${base}/track-order`,
      magicLinkUrl: i.magicLinkToken ? magicLinkUrl(i.magicLinkToken, settings.storeUrl) : null,
      siteUrl: settings.storeUrl,
      siteName: settings.siteName,
      tagline: settings.seo.description,
    })
    await sendEmailLogged('vendor-packages-placed', {
      to: i.to, subject, html,
      context: { orders: i.packages.map(p => p.orderCode ?? p.orderId) },
    })
  } catch (e) {
    console.warn('[vendor-orders] customer mail failed (non-fatal):', e)
  }
}

/**
 * Who hears of a shop's new website order: the vendor's owners, and its members with the
 * MANAGER role on that shop or on every shop (the holders of siteorders.manage, Task 11). A seller
 * the admin registered has no members until its claim link is used; its notices then go where the
 * owner notices go (unclaimedRecipients), so an order, a reminder or a timeout is never sent to nobody.
 */
async function managerEmails(shopId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ email: string | null }[]>`
    SELECT DISTINCT p.email
      FROM shops s
      JOIN vendor_members m ON m.vendor_id = s.vendor_id
      JOIN profiles p ON p.id = m.profile_id
     WHERE s.id = ${shopId}
       AND (m.is_owner OR EXISTS (
             SELECT 1 FROM shop_roles r
              WHERE r.member_id = m.id AND r.role = 'MANAGER' AND (r.shop_id IS NULL OR r.shop_id = s.id)))
  `
  const emails = rows.map(r => r.email?.trim() ?? '').filter(Boolean)
  if (emails.length) return emails
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { vendorId: true } })
  if (!shop) return []
  return (await unclaimedRecipients([shop.vendorId])).get(shop.vendorId) ?? []
}

/** One notice per package to its shop's managers: the order code and a link, no customer detail. */
export async function notifyShopsOfNewOrders(packages: { shopId: string; shopName: string; orderCode: string | null }[]): Promise<void> {
  for (const p of packages) {
    try {
      for (const to of await managerEmails(p.shopId)) {
        await sendNewSiteOrderEmail(to, { shopName: p.shopName, orderCode: p.orderCode })
      }
    } catch (e) {
      console.warn('[vendor-orders] shop notice failed (non-fatal):', e)
    }
  }
}

// ---------------------------------------------------------------------------------------------
// A seller order that changed: the customer's mail (when an email exists), the customer's phone
// for a hand-over and for every cancellation the customer did not make, and the shop's notices.
// Called after the change committed; every part is best effort and never throws.

export type VendorChange =
  | 'accepted' | 'handed-over' | 'attempt-failed' | 'delivered' | 'returned'
  | 'cancelled-by-customer' | 'cancelled-by-seller' | 'cancelled-by-system' | 'cancelled-by-admin'

export interface ChangedOrder {
  id: string
  orderCode: string | null
  name: string
  email: string | null
  phone: string
  shopId: string
  shopName: string
  cancelReason?: string | null
  /** For a hand-over: the courier's name as the customer may see it, and the tracking number. */
  courier?: { name: string; trackingId: string | null } | null
}

const codeFor = (o: { id: string; orderCode: string | null }) => o.orderCode ?? o.id.slice(0, 8).toUpperCase()

async function customerMail(change: VendorChange, o: ChangedOrder): Promise<void> {
  if (!o.email) return
  const settings = await getSiteSettings()
  const brand = { siteUrl: settings.storeUrl, siteName: settings.siteName, tagline: settings.seo.description }
  const orderUrl = `${settings.storeUrl.replace(/\/+$/, '')}/track-order/${encodeURIComponent(codeFor(o))}`
  const seller = { name: o.shopName }
  const base = { orderId: o.id, orderCode: o.orderCode, recipientName: o.name, orderUrl, seller, ...brand }
  let event: 'shipment-update' | 'delivery-dispatched' | 'delivery-exception' | 'customer-order-cancelled'
  let rendered: { subject: string; html: string }
  switch (change) {
    case 'accepted':
    case 'delivered':
      event = 'shipment-update'
      rendered = await renderEmail(event, {
        orderId: o.id, orderCode: o.orderCode, recipientName: o.name, status: change === 'accepted' ? 'ACCEPTED' : 'DELIVERED', trackingUrl: orderUrl, seller, ...brand,
      })
      break
    case 'handed-over':
      event = 'delivery-dispatched'
      rendered = await renderEmail(event, {
        ...base, courierName: o.courier?.name ?? "the seller's courier", trackingNumber: o.courier?.trackingId ?? null, etaText: null,
      })
      break
    case 'attempt-failed':
    case 'returned':
      event = 'delivery-exception'
      rendered = await renderEmail(event, { ...base, kind: change === 'returned' ? 'CANCELLED' : 'DELIVERY_ATTEMPT_FAILED', comment: null })
      break
    default:
      event = 'customer-order-cancelled'
      rendered = await renderEmail(event, { ...base, total: 0, paymentMethod: 'Cash on Delivery', refundPending: false })
  }
  await sendEmailLogged(event, { to: o.email, subject: rendered.subject, html: rendered.html, context: { orderId: o.id, vendorChange: change } })
}

/**
 * A cancellation the customer did not make, to the order's phone: the owner's approved template
 * when WHATSAPP_TEMPLATE_ORDER_CANCELLED names one, else free text (it reaches the buyer only
 * inside WhatsApp's 24 hour window). Silent with no token; the attempt is logged either way.
 */
export async function phoneCancelNotice(o: { id: string; orderCode: string | null; phone: string; shopName: string }): Promise<void> {
  if (!o.phone) return
  let messageId: string | null = null
  let error: string | undefined
  try {
    const template = (await getSetting('WHATSAPP_TEMPLATE_ORDER_CANCELLED').catch(() => null))?.trim()
    messageId = template
      ? await sendWhatsAppTemplate(o.phone, template, [{ type: 'body', parameters: [{ type: 'text', text: codeFor(o) }, { type: 'text', text: o.shopName }] }])
      : await sendWhatsAppText(o.phone, `Your order ${codeFor(o)} from ${o.shopName} was cancelled. Nothing was charged.`)
  } catch (e) {
    error = String(e)
  }
  await prisma.notificationLog.create({
    data: { orderId: o.id, type: 'ORDER_CANCELLED', phone: o.phone, status: messageId ? 'SENT' : 'FAILED', error },
  }).catch(() => {})
}

async function shopNotice(change: VendorChange, o: ChangedOrder): Promise<void> {
  const m = { shopName: o.shopName, orderCode: o.orderCode }
  const timedOut = change === 'cancelled-by-system' && (o.cancelReason === 'ACCEPT_TIMEOUT' || o.cancelReason === 'HANDOVER_TIMEOUT')
  if (change !== 'cancelled-by-customer' && change !== 'returned' && !timedOut) return
  for (const to of await managerEmails(o.shopId)) {
    if (change === 'cancelled-by-customer') await sendOrderCancelledByBuyer(to, m)
    else if (change === 'returned') await sendOrderReturned(to, m)
    else await sendOrderTimedOut(to, { ...m, reason: o.cancelReason as 'ACCEPT_TIMEOUT' | 'HANDOVER_TIMEOUT' })
  }
}

/** Everything a change tells the customer and the shop. Never throws. */
export async function sendVendorOrderNotices(change: VendorChange, o: ChangedOrder): Promise<void> {
  try { await customerMail(change, o) } catch (e) { console.warn('[vendor-orders] customer notice failed (non-fatal):', e) }
  try {
    if (change === 'handed-over') {
      const settings = await getSiteSettings()
      await sendShippingNotification(o.id, o.phone, `${settings.storeUrl.replace(/\/+$/, '')}/track-order/${encodeURIComponent(codeFor(o))}`)
    } else if (change === 'cancelled-by-seller' || change === 'cancelled-by-system' || change === 'cancelled-by-admin') {
      await phoneCancelNotice(o)
    }
  } catch (e) { console.warn('[vendor-orders] phone notice failed (non-fatal):', e) }
  try { await shopNotice(change, o) } catch (e) { console.warn('[vendor-orders] shop notice failed (non-fatal):', e) }
}

/** The one reminder to the shop's managers before the accept deadline. Never throws. */
export async function sendAcceptReminders(o: { shopId: string; shopName: string; orderCode: string | null; acceptBy: Date }): Promise<void> {
  try {
    for (const to of await managerEmails(o.shopId)) await sendAcceptReminder(to, o)
  } catch (e) {
    console.warn('[vendor-orders] reminder failed (non-fatal):', e)
  }
}
