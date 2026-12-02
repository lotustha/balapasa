import 'server-only'
import { prisma } from '@/lib/prisma'
import { sendEmailLogged } from '@/lib/email'
import { render as renderEmail } from '@/lib/emails/registry'
import { getSiteSettings } from '@/lib/site-settings'
import { magicLinkUrl } from '@/lib/magic-link'
import { sendNewSiteOrderEmail } from '@/lib/vendor/emails'
import { returnsLine } from './split'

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
 * MANAGER role on that shop or on every shop (the holders of siteorders.manage, Task 11).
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
  return rows.map(r => r.email?.trim() ?? '').filter(Boolean)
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
