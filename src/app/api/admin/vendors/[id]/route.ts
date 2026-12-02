import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { nextStatus } from '@/lib/vendor/admin-rules'
import { sendDecisionEmail } from '@/lib/vendor/emails'
import { body } from '@/lib/vendor/http'
import { deleteArchivedCatalog, resetShopAppearance, stampPublicSinceQuietly, updateShopCatalog } from '@/lib/catalog/admin'
import { ordersToday } from '@/lib/catalog/shop-day'
import { IDENTITY_MATCH_ADMIN, LIFT_BAN_FIRST, banActionRefusal, identitiesOf } from '@/lib/catalog/blacklist'
import { isIdentityBlocked } from '@/lib/catalog/blacklist-store'
import { ensureCreditAccountQuietly } from '@/lib/vendor/apply'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

const VENDOR_BAN_SELECT = {
  id: true, reason: true, note: true, vendorNote: true, createdAt: true, createdBy: true,
} as const
const SHOP_BAN_SELECT = { ...VENDOR_BAN_SELECT, shopId: true, vendorBanId: true } as const
type BanRow = { id: string; reason: string; note: string; vendorNote: string | null; createdAt: Date; createdBy: string; shopId?: string | null; vendorBanId?: string | null }

// Everything the admin sees about one vendor. The sealed Daraz tokens are never selected.
// Each shop carries its place on the storefront: products counted live, and today's website orders.
async function load(id: string) {
  const vendor = await prisma.vendor.findUnique({
    where: { id },
    select: {
      id: true, name: true, contactName: true, phone: true, email: true, pan: true, status: true, isPlatform: true,
      notes: true, decisionNote: true, submittedAt: true, approvedAt: true, createdAt: true, bannedAt: true,
      shops: {
        // The id breaks ties, so two shops made in the same moment do not swap places after a save.
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true, name: true, slug: true, status: true, pickupAddress: true, phone: true, createdAt: true,
          listed: true, publicSince: true, catalogSync: true, pricePercent: true, tier: true, dailyOrderLimit: true,
          featured: true, catalogSyncedAt: true, catalogStatus: true, catalogNote: true,
          logo: true, banner: true, pageTemplate: true, accent: true, bannedAt: true,
          connection: { select: { status: true, accountName: true, sellerId: true, lastSyncAt: true, connectedAt: true, expiresAt: true } },
          _count: { select: { orders: true } },
        },
      },
      members: { orderBy: { createdAt: 'asc' }, select: { id: true, profileId: true, isOwner: true, roles: { select: { shopId: true, role: true } } } },
    },
  })
  if (!vendor) return null
  const shopIds = vendor.shops.map(s => s.id)
  const [profiles, failedRuns, productCounts, website, shopBans, vendorBan] = await Promise.all([
    prisma.profile.findMany({ where: { id: { in: vendor.members.map(m => m.profileId) } }, select: { id: true, name: true, email: true, emailVerifiedAt: true } }),
    prisma.syncRun.findMany({
      where: { shopId: { in: shopIds }, status: 'FAILED', startedAt: { gte: new Date(Date.now() - 7 * 86_400_000) } },
      orderBy: { startedAt: 'desc' }, take: 10, select: { id: true, shopId: true, summary: true, startedAt: true },
    }),
    prisma.product.groupBy({ by: ['shopId'], where: { shopId: { in: shopIds } }, _count: true }),
    ordersToday(shopIds),
    // The active bans, with the private note: this page is for admins only.
    prisma.shopBan.findMany({ where: { shopId: { in: shopIds }, liftedAt: null }, select: SHOP_BAN_SELECT }),
    prisma.vendorBan.findFirst({ where: { vendorId: id, liftedAt: null }, select: VENDOR_BAN_SELECT }),
  ])
  const byId = new Map(profiles.map(p => [p.id, p]))
  const creatorIds = [...new Set([...shopBans.map(b => b.createdBy), ...(vendorBan ? [vendorBan.createdBy] : [])])]
  const creators = creatorIds.length ? await prisma.profile.findMany({ where: { id: { in: creatorIds } }, select: { id: true, name: true, email: true } }) : []
  const creatorName = new Map(creators.map(p => [p.id, p.name || p.email]))
  const ban = (b: BanRow) => ({
    banId: b.id, reason: b.reason, note: b.note, vendorNote: b.vendorNote, createdAt: b.createdAt,
    createdBy: creatorName.get(b.createdBy) ?? null, vendorBanId: b.vendorBanId ?? null,
  })
  return {
    ...vendor,
    ban: vendorBan ? ban(vendorBan) : null,
    shops: vendor.shops.map(s => ({
      ...s,
      ban: (() => { const b = shopBans.find(x => x.shopId === s.id); return b ? ban(b) : null })(),
      products: productCounts.find(c => c.shopId === s.id)?._count ?? 0,
      websiteOrdersToday: website[s.id] ?? 0,
    })),
    members: vendor.members.map(m => ({ ...m, name: byId.get(m.profileId)?.name ?? null, email: byId.get(m.profileId)?.email ?? '', emailVerified: Boolean(byId.get(m.profileId)?.emailVerifiedAt) })),
    failedRuns,
  }
}

/** Whether this shop of the vendor is banned. */
async function shopIsBanned(vendorId: string, shopId: string): Promise<boolean> {
  return (await prisma.shop.count({ where: { id: shopId, vendorId, bannedAt: { not: null } } })) > 0
}

/** The vendor's phone, email and PAN, and its owners' email and phone, against the blocked identities. */
async function matchesBlacklist(vendor: { id: string; phone: string; email: string; pan: string | null }): Promise<boolean> {
  const owners = await prisma.vendorMember.findMany({ where: { vendorId: vendor.id, isOwner: true }, select: { profileId: true } })
  const profiles = owners.length
    ? await prisma.profile.findMany({ where: { id: { in: owners.map(o => o.profileId) } }, select: { email: true, phone: true } })
    : []
  return isIdentityBlocked(identitiesOf({
    phones: [vendor.phone, ...profiles.map(p => p.phone)],
    emails: [vendor.email, ...profiles.map(p => p.email)],
    pans: [vendor.pan],
  }))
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
//   { shopId, catalog: { listed?, catalogSync?, tier?, dailyOrderLimit?, featured?, confirm? } }
//                                                                        the shop's place on the storefront
//   { shopId, deleteCatalog: true, confirm }                             delete a removed shop's products; answers { deleted }
//   { shopId, appearance: 'remove-logo' | 'remove-banner' | 'reset-look' } take down a picture, or reset template and colour
// Each write that can change what a customer sees stamps first public moments and revalidates the storefront.
export async function PATCH(req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  const input = await body(req)
  const vendor = await prisma.vendor.findUnique({ where: { id }, select: { id: true, name: true, email: true, phone: true, pan: true, status: true, isPlatform: true, bannedAt: true } })
  if (!vendor) return Response.json({ error: 'Not found' }, { status: 404 })

  if (typeof input.action === 'string') {
    // A seller ban freezes the status: approve, reject, suspend and reinstate wait for the lift.
    const frozen = banActionRefusal(vendor, input.action)
    if (frozen) return Response.json({ error: frozen }, { status: 409 })
    // An application made, verified or edited before a ban on the same person is caught here.
    if (input.action === 'approve' && await matchesBlacklist(vendor)) {
      return Response.json({ error: IDENTITY_MATCH_ADMIN }, { status: 409 })
    }
    const status = nextStatus(vendor, input.action)
    if (!status) return Response.json({ error: `A ${vendor.status.toLowerCase()} vendor cannot be ${input.action === 'approve' ? 'approved' : input.action === 'reject' ? 'rejected' : input.action === 'suspend' ? 'suspended' : 'reinstated'}` }, { status: 409 })
    const note = typeof input.note === 'string' ? input.note.trim().slice(0, 1000) || null : null
    const deciding = input.action === 'approve' || input.action === 'reject'
    await prisma.vendor.update({
      where: { id },
      data: { status, ...(deciding ? { decisionNote: note } : {}), ...(input.action === 'approve' ? { approvedAt: new Date() } : {}) },
    })
    if (input.action === 'approve') await ensureCreditAccountQuietly(id)
    // Reinstating or approving a vendor can make its listed shops public; suspending hides them.
    await stampPublicSinceQuietly()
    revalidatePath('/', 'layout')
    if (deciding) await sendDecisionEmail(vendor, input.action === 'approve', note)
  } else if (typeof input.notes === 'string') {
    await prisma.vendor.update({ where: { id }, data: { notes: input.notes.trim().slice(0, 4000) || null } })
  } else if (typeof input.shopId === 'string' && await shopIsBanned(id, input.shopId)) {
    // Pause, catalog, appearance and delete wait for the lift; delete would free the shop's skus.
    return Response.json({ error: LIFT_BAN_FIRST }, { status: 409 })
  } else if (typeof input.shopId === 'string' && input.catalog !== undefined) {
    const result = await updateShopCatalog(id, input.shopId, input.catalog)
    if (!result) return Response.json({ error: 'Not found' }, { status: 404 })
    if ('error' in result) return Response.json({ error: result.error }, { status: 400 })
    // The platform's own shop is not unlisted or limited until its name is typed. Nothing was written.
    if ('confirm' in result) return Response.json({ confirm: result.confirm, message: result.message }, { status: 409 })
    await stampPublicSinceQuietly()
    revalidatePath('/', 'layout')
  } else if (typeof input.shopId === 'string' && input.appearance !== undefined) {
    const result = await resetShopAppearance(id, input.shopId, input.appearance)
    if (!result) return Response.json({ error: 'Not found' }, { status: 404 })
    if ('error' in result) return Response.json({ error: result.error }, { status: 400 })
    revalidatePath('/', 'layout')
  } else if (typeof input.shopId === 'string' && input.deleteCatalog === true) {
    const result = await deleteArchivedCatalog(id, input.shopId, typeof input.confirm === 'string' ? input.confirm : '')
    if (!result) return Response.json({ error: 'Not found' }, { status: 404 })
    if ('error' in result) return Response.json({ error: result.error }, { status: 400 })
    revalidatePath('/', 'layout')
    return Response.json(result)
  } else if (typeof input.shopId === 'string') {
    if (input.shopStatus !== 'ACTIVE' && input.shopStatus !== 'PAUSED') return Response.json({ error: 'shopStatus must be ACTIVE or PAUSED' }, { status: 400 })
    // The vendor id in the WHERE keeps this to a shop of the vendor on this page.
    const changed = await prisma.shop.updateMany({ where: { id: input.shopId, vendorId: id, status: { not: 'ARCHIVED' }, bannedAt: null }, data: { status: input.shopStatus } })
    if (!changed.count) return Response.json({ error: 'Not found' }, { status: 404 })
    // A seller's paused shop is closed on the storefront while listings are live.
    revalidatePath('/', 'layout')
  } else {
    return Response.json({ error: 'Nothing to change' }, { status: 400 })
  }
  return Response.json(await load(id))
}
