import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { nextStatus } from '@/lib/vendor/admin-rules'
import { sendDecisionEmail } from '@/lib/vendor/emails'
import { body } from '@/lib/vendor/http'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// Everything the admin sees about one vendor. The sealed Daraz tokens are never selected.
async function load(id: string) {
  const vendor = await prisma.vendor.findUnique({
    where: { id },
    select: {
      id: true, name: true, contactName: true, phone: true, email: true, pan: true, status: true, isPlatform: true,
      notes: true, decisionNote: true, submittedAt: true, approvedAt: true, createdAt: true,
      shops: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true, name: true, slug: true, status: true, pickupAddress: true, phone: true, createdAt: true,
          connection: { select: { status: true, accountName: true, sellerId: true, lastSyncAt: true, connectedAt: true, expiresAt: true } },
          _count: { select: { orders: true } },
        },
      },
      members: { orderBy: { createdAt: 'asc' }, select: { id: true, profileId: true, isOwner: true, roles: { select: { shopId: true, role: true } } } },
    },
  })
  if (!vendor) return null
  const [profiles, failedRuns] = await Promise.all([
    prisma.profile.findMany({ where: { id: { in: vendor.members.map(m => m.profileId) } }, select: { id: true, name: true, email: true, emailVerifiedAt: true } }),
    prisma.syncRun.findMany({
      where: { shopId: { in: vendor.shops.map(s => s.id) }, status: 'FAILED', startedAt: { gte: new Date(Date.now() - 7 * 86_400_000) } },
      orderBy: { startedAt: 'desc' }, take: 10, select: { id: true, shopId: true, summary: true, startedAt: true },
    }),
  ])
  const byId = new Map(profiles.map(p => [p.id, p]))
  return {
    ...vendor,
    members: vendor.members.map(m => ({ ...m, name: byId.get(m.profileId)?.name ?? null, email: byId.get(m.profileId)?.email ?? '', emailVerified: Boolean(byId.get(m.profileId)?.emailVerifiedAt) })),
    failedRuns,
  }
}

export async function GET(_req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const vendor = await load((await ctx.params).id)
  return vendor ? Response.json(vendor) : Response.json({ error: 'Not found' }, { status: 404 })
}

// PATCH one of:
//   { action: 'approve' | 'reject' | 'suspend' | 'reinstate', note? }   the note is shown to the applicant
//   { notes }                                                            the admin's private notes
//   { shopId, shopStatus: 'ACTIVE' | 'PAUSED' }                           pause or resume a shop's Daraz orders
export async function PATCH(req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  const input = await body(req)
  const vendor = await prisma.vendor.findUnique({ where: { id }, select: { id: true, name: true, email: true, status: true, isPlatform: true } })
  if (!vendor) return Response.json({ error: 'Not found' }, { status: 404 })

  if (typeof input.action === 'string') {
    const status = nextStatus(vendor, input.action)
    if (!status) return Response.json({ error: `A ${vendor.status.toLowerCase()} vendor cannot be ${input.action === 'approve' ? 'approved' : input.action === 'reject' ? 'rejected' : input.action === 'suspend' ? 'suspended' : 'reinstated'}` }, { status: 409 })
    const note = typeof input.note === 'string' ? input.note.trim().slice(0, 1000) || null : null
    const deciding = input.action === 'approve' || input.action === 'reject'
    await prisma.vendor.update({
      where: { id },
      data: { status, ...(deciding ? { decisionNote: note } : {}), ...(input.action === 'approve' ? { approvedAt: new Date() } : {}) },
    })
    if (deciding) await sendDecisionEmail(vendor, input.action === 'approve', note)
  } else if (typeof input.notes === 'string') {
    await prisma.vendor.update({ where: { id }, data: { notes: input.notes.trim().slice(0, 4000) || null } })
  } else if (typeof input.shopId === 'string') {
    if (input.shopStatus !== 'ACTIVE' && input.shopStatus !== 'PAUSED') return Response.json({ error: 'shopStatus must be ACTIVE or PAUSED' }, { status: 400 })
    // The vendor id in the WHERE keeps this to a shop of the vendor on this page.
    const changed = await prisma.shop.updateMany({ where: { id: input.shopId, vendorId: id, status: { not: 'ARCHIVED' } }, data: { status: input.shopStatus } })
    if (!changed.count) return Response.json({ error: 'Not found' }, { status: 404 })
  } else {
    return Response.json({ error: 'Nothing to change' }, { status: 400 })
  }
  return Response.json(await load(id))
}
