// Where a notice meant for a seller's owners or managers goes while nobody has claimed the seller
// yet (the admin registered it, admin-register.ts). Shared by ownerEmails (vendor-orders/admin.ts:
// credit, rate and ban notices) and managerEmails (vendor-orders/notices.ts: new orders, accept
// reminders, timeouts, cancellations), so neither kind of notice is lost before the claim. Its own
// module: notices.ts cannot import admin.ts, which imports actions.ts, which imports notices.ts.
import { prisma } from '@/lib/prisma'
import { getSetting } from '@/lib/appSettings'
import { ownerRecipients } from '@/lib/vendor/team-rules'

/**
 * For each of these vendors that is not the platform's own and has no owner: the address its live
 * claim link went to, or, with no live link, the platform's notification address (ownerRecipients).
 * Vendors with an owner, and the platform vendor, are left out of the map.
 */
export async function unclaimedRecipients(vendorIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (!vendorIds.length) return out
  const vendors = await prisma.vendor.findMany({
    where: { id: { in: vendorIds }, isPlatform: false, members: { none: { isOwner: true } } },
    select: { id: true, invites: { where: { asOwner: true, acceptedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take: 1, select: { email: true } } },
  })
  if (!vendors.length) return out
  const adminEmail = (await getSetting('ORDER_NOTIFICATION_EMAIL').catch(() => null)) ?? null
  for (const v of vendors) {
    const to = ownerRecipients({ isPlatform: false, owners: [], claimEmail: v.invites[0]?.email ?? null, adminEmail })
    if (to.length) out.set(v.id, to)
  }
  return out
}
