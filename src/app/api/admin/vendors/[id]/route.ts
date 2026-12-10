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
import { LIVE_KEY, shopState, whySelling, type ShopFacts } from '@/lib/catalog/shop-state'
import { adminShopModes } from '@/lib/catalog/admin-modes-store'
import { getSellingSettings } from '@/lib/vendor-orders/settings'
import { setVendorRate, suspendVendorOrders } from '@/lib/vendor-orders/admin'
import { nepalToday } from '@/lib/vendor-orders/report-rules'
import { ruleWords, shopRuleOfRow } from '../../../../../../scripts/daraz/shop-rule.mjs'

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
      notes: true, decisionNote: true, submittedAt: true, approvedAt: true, createdAt: true, bannedAt: true, commissionBps: true,
      creditAccount: { select: { balancePaisa: true, heldPaisa: true } },
      shops: {
        // The id breaks ties, so two shops made in the same moment do not swap places after a save.
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true, name: true, slug: true, status: true, pickupAddress: true, phone: true, createdAt: true,
          listed: true, publicSince: true, catalogSync: true, pricePercent: true, priceRule: true, priceAmount: true, tier: true, dailyOrderLimit: true,
          featured: true, catalogSyncedAt: true, catalogStatus: true, catalogNote: true,
          logo: true, banner: true, pageTemplate: true, accent: true, bannedAt: true,
          sellingSince: true, tierPinned: true, score: true, darazStockWriteback: true,
          connection: { select: { status: true, accountName: true, sellerId: true, lastSyncAt: true, connectedAt: true, expiresAt: true } },
          _count: { select: { orders: true } },
        },
      },
      members: { orderBy: { createdAt: 'asc' }, select: { id: true, profileId: true, isOwner: true, roles: { select: { shopId: true, role: true } } } },
      // The newest unused owner claim link: whom it went to and until when, for the Team card's resend.
      invites: { where: { asOwner: true, acceptedAt: null }, orderBy: { createdAt: 'desc' }, take: 1, select: { email: true, expiresAt: true, createdAt: true } },
    },
  })
  if (!vendor) return null
  const shopIds = vendor.shops.map(s => s.id)
  const [profiles, failedRuns, productCounts, website, shopBans, vendorBan, settings, backlog, pendingRate] = await Promise.all([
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
    getSellingSettings(),
    prisma.vendorOrder.groupBy({ by: ['shopId'], where: { shopId: { in: shopIds }, stage: 'NEW' }, _count: true }),
    prisma.commissionChange.findFirst({ where: { scope: 'VENDOR', scopeId: id, appliedAt: null }, select: { newBps: true, effectiveAt: true } }),
  ])
  const { creditAccount: account, ...shown } = vendor
  const floorPaisa = settings.floorRs * 100
  const now = new Date()
  // Each shop's holiday or maintenance with its history, and the listings switch (the platform's own shop follows it).
  const [modes, listings] = await Promise.all([
    adminShopModes(shopIds, now),
    prisma.appSetting.findUnique({ where: { key: LIVE_KEY }, select: { value: true } }),
  ])
  // Why a selling shop is closed, with both switches treated as on: the shop's own reasons, for the admin only.
  const closedWhy = (s: (typeof vendor.shops)[number]): string | null => {
    if (vendor.isPlatform || !s.sellingSince) return null
    const facts: ShopFacts = {
      status: s.status, listed: s.listed, vendorStatus: vendor.status, isPlatform: false, dailyOrderLimit: s.dailyOrderLimit,
      ordersToday: website[s.id] ?? 0, catalogSyncedAt: s.catalogSyncedAt, banned: !!s.bannedAt || !!vendor.bannedAt, selling: true,
      creditShort: !account || account.balancePaisa - account.heldPaisa <= floorPaisa,
      backlogFull: s.dailyOrderLimit != null && (backlog.find(b => b.shopId === s.id)?._count ?? 0) >= s.dailyOrderLimit,
    }
    const st = shopState(facts, true, now, true)
    if (st.state === 'open') return null
    if (st.state === 'hidden') return 'hidden'
    return st.reason === 'busy' ? whySelling(facts) : st.reason
  }
  const byId = new Map(profiles.map(p => [p.id, p]))
  const creatorIds = [...new Set([...shopBans.map(b => b.createdBy), ...(vendorBan ? [vendorBan.createdBy] : [])])]
  const creators = creatorIds.length ? await prisma.profile.findMany({ where: { id: { in: creatorIds } }, select: { id: true, name: true, email: true } }) : []
  const creatorName = new Map(creators.map(p => [p.id, p.name || p.email]))
  const ban = (b: BanRow) => ({
    banId: b.id, reason: b.reason, note: b.note, vendorNote: b.vendorNote, createdAt: b.createdAt,
    createdBy: creatorName.get(b.createdBy) ?? null, vendorBanId: b.vendorBanId ?? null,
  })
  return {
    ...shown,
    ban: vendorBan ? ban(vendorBan) : null,
    credit: vendor.isPlatform ? null : {
      balancePaisa: account?.balancePaisa ?? 0, heldPaisa: account?.heldPaisa ?? 0, hasAccount: !!account,
      availablePaisa: (account?.balancePaisa ?? 0) - (account?.heldPaisa ?? 0), floorPaisa, warnPaisa: settings.warnRs * 100,
    },
    defaultBps: settings.commissionBps,
    pendingRate: pendingRate ? { bps: pendingRate.newBps, effectiveAt: pendingRate.effectiveAt } : null,
    // Whether it lapsed is decided here, with the server's clock, so the page renders the same every time.
    claimLink: vendor.isPlatform || !vendor.invites[0] ? null : { ...vendor.invites[0], expired: vendor.invites[0].expiresAt.getTime() <= now.getTime() },
    today: nepalToday(now),
    listingsLive: listings?.value === 'true',
    shops: vendor.shops.map(s => ({
      ...s,
      closedWhy: closedWhy(s),
      modes: modes[s.id] ?? null,
      // The seller's price rule against Daraz, in words ("8% below Daraz"). The seller sets it; the admin reads it.
      priceRuleWords: ruleWords(shopRuleOfRow(s)),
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
//   { commissionBps: percent | null, effectiveOn?, withdrawOnly? }       the vendor's own rate; null takes it away; the rate in force
//                                                                        again withdraws a change waiting for its day
//   { shopId, pin: boolean }                                             keep (or free) a hand-set tier and limit from the score job
//   { shopId, writeback: boolean }                                       the shop's Daraz stock write-back (does nothing until the job runs)
// Suspending also cancels the vendor's website orders that are not with a courier yet: { suspended: { cancelled, left } }.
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
    if (input.action === 'suspend') {
      const suspended = await suspendVendorOrders(id, guard.user.sub)
      return Response.json({ ...(await load(id)), suspended })
    }
  } else if (Object.hasOwn(input, 'commissionBps')) {
    const r = await setVendorRate(id, input.commissionBps, guard.user.sub, typeof input.effectiveOn === 'string' ? input.effectiveOn : undefined, { withdrawOnly: input.withdrawOnly === true })
    if (!r) return Response.json({ error: "The website's own shops pay no commission." }, { status: 400 })
    if ('error' in r) return Response.json({ error: r.error }, { status: 400 })
  } else if (typeof input.notes === 'string') {
    await prisma.vendor.update({ where: { id }, data: { notes: input.notes.trim().slice(0, 4000) || null } })
  } else if (typeof input.shopId === 'string' && await shopIsBanned(id, input.shopId)) {
    // Pause, catalog, appearance and delete wait for the lift; delete would free the shop's skus.
    return Response.json({ error: LIFT_BAN_FIRST }, { status: 409 })
  } else if (typeof input.shopId === 'string' && typeof input.pin === 'boolean') {
    const changed = await prisma.shop.updateMany({ where: { id: input.shopId, vendorId: id, status: { not: 'ARCHIVED' } }, data: { tierPinned: input.pin } })
    if (!changed.count) return Response.json({ error: 'Not found' }, { status: 404 })
  } else if (typeof input.shopId === 'string' && typeof input.writeback === 'boolean') {
    if (vendor.isPlatform) return Response.json({ error: "The website's own shop keeps its own Daraz stock settings." }, { status: 400 })
    const changed = await prisma.shop.updateMany({ where: { id: input.shopId, vendorId: id, status: { not: 'ARCHIVED' } }, data: { darazStockWriteback: input.writeback } })
    if (!changed.count) return Response.json({ error: 'Not found' }, { status: 404 })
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
