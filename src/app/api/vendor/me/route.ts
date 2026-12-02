import { prisma } from '@/lib/prisma'
import { getVendorAccess } from '@/lib/vendor/context'

export const dynamic = 'force-dynamic'

// GET /api/vendor/me: who the caller is in the vendor panel. Answers for vendors that are not
// active too, so the panel can show "waiting for approval", "rejected" or "suspended".
export async function GET() {
  const found = await getVendorAccess()
  if (!found) return Response.json({ error: 'Not authenticated' }, { status: 401 })
  const { user, access } = found
  if (!access) return Response.json({ vendor: null, user: { name: user.name ?? null, email: user.email } })

  const vendor = await prisma.vendor.findUnique({ where: { id: access.vendorId }, select: { submittedAt: true, decisionNote: true } })
  // The active seller ban, as the vendor may read it: never the admin's private note.
  const ban = access.vendorBanned ? await prisma.vendorBan.findFirst({
    where: { vendorId: access.vendorId, liftedAt: null },
    select: { id: true, reason: true, vendorNote: true, createdAt: true, reviewRequestedAt: true, reviewAnswer: true, reviewAnsweredAt: true },
  }) : null
  return Response.json({
    user: { name: user.name ?? null, email: user.email },
    vendor: {
      id: access.vendorId, name: access.vendorName, status: access.vendorStatus, isPlatform: access.isPlatform,
      submitted: Boolean(vendor?.submittedAt), decisionNote: access.vendorStatus === 'REJECTED' ? vendor?.decisionNote ?? null : null,
    },
    isOwner: access.isOwner,
    can: {
      orders: access.can('orders.view'), syncLog: access.can('synclog.view'), products: access.can('catalog.view'),
      team: access.can('team.manage'), account: access.can('account.manage'), shops: access.can('shops.manage'),
    },
    otherVendors: access.otherVendors,
    // A seller ban: the panel opens read-only, with the ban card above every page.
    vendorBanned: access.vendorBanned,
    vendorBan: ban ? {
      banId: ban.id, reason: ban.reason, vendorNote: ban.vendorNote, since: ban.createdAt,
      reviewRequestedAt: ban.reviewRequestedAt, reviewAnswer: ban.reviewAnswer, reviewAnsweredAt: ban.reviewAnsweredAt,
    } : null,
  })
}
