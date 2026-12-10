// The platform admin registering a seller directly (Vendors, "Register vendor"), and adding a shop
// to an existing seller. The seller skips the application: the vendor is ACTIVE at once with its
// first shop, and the owner gets an emailed claim link (an invite with asOwner). Until someone
// claims it the vendor has no members, so nobody can enter its panel; notices meant for its owners
// go to the claim link's address (unclaimedRecipients in unclaimed.ts). A link that lapsed or went to
// a wrong address is replaced with resendClaimLink.
// Every function here is called behind requireRole('ADMIN').
import { prisma } from '@/lib/prisma'
import { canResendClaim, checkRegistration, claimLinkEmail, registrationIdentities } from '@/lib/vendor/team-rules'
import { shopNameProblem } from '@/lib/vendor/slug'
import { insertShop, withSlugRetry } from '@/lib/vendor/queries'
import { newInviteToken } from '@/lib/vendor/team'
import { ensureCreditAccountQuietly } from '@/lib/vendor/apply'
import { sendOwnerInviteEmail } from '@/lib/vendor/emails'
import { isIdentityBlocked } from '@/lib/catalog/blacklist-store'
import { IDENTITY_MATCH_ADMIN, LIFT_SELLER_BAN_FIRST, identitiesOf } from '@/lib/catalog/blacklist'

type Result<T> = { ok: true; data: T } | { ok: false; error: string; status: number }
const fail = (error: string, status = 400) => ({ ok: false as const, error, status })
const SLUG_RACE = 'Could not create the shop. Try a different name.'

/**
 * POST /api/admin/vendors. Checks the details as an application is checked, refuses details on the
 * blacklist, then writes the vendor, its first shop and the owner's claim link in one transaction:
 * either all three exist or none does. The credit account and the email follow, and never fail it.
 */
export async function registerVendor(adminId: string, input: unknown): Promise<Result<{ vendorId: string; shopId: string }>> {
  const checked = checkRegistration(input, shopNameProblem)
  if (!checked.ok) return fail(checked.error)
  const { vendor, shop } = checked.data

  // An account already using the owner's email brings its phone into the check, as an owner's would.
  const existing = await prisma.profile.findFirst({ where: { email: { equals: vendor.email, mode: 'insensitive' } }, select: { phone: true } })
  if (await isIdentityBlocked(identitiesOf(registrationIdentities(checked.data, existing)))) return fail(IDENTITY_MATCH_ADMIN, 409)

  const claim = newInviteToken()
  const now = new Date()
  const created = await withSlugRetry(() => prisma.$transaction(async tx => {
    // Approved by the admin who registers it: submitted and approved in the same moment.
    const row = await tx.vendor.create({
      data: { ...vendor, status: 'ACTIVE', submittedAt: now, approvedAt: now },
      select: { id: true },
    })
    const first = await insertShop(tx, row.id, { name: shop.name, phone: shop.phone, pickupAddress: shop.pickupAddress, isPlatform: false })
    // Ownership, not shop roles: grants stays empty and acceptInvite makes the holder the owner.
    await tx.vendorInvite.create({
      data: { vendorId: row.id, email: vendor.email, grants: [], asOwner: true, tokenHash: claim.tokenHash, invitedBy: adminId, expiresAt: claim.expiresAt },
    })
    return { vendorId: row.id, shopId: first.id }
  }))
  if (!created) return fail(SLUG_RACE, 409)

  await ensureCreditAccountQuietly(created.vendorId)
  await sendOwnerInviteEmail({ email: vendor.email, token: claim.token, vendorName: vendor.name, shopName: shop.name })
  return { ok: true, data: created }
}

/**
 * POST /api/admin/vendors/[id]/claim { email? }: a new owner claim link for a seller nobody has
 * claimed, because the first one lapsed or went to a mistyped address. Only the admin can do this:
 * an unclaimed seller has no member to send invites. A corrected address is checked against the
 * blacklist as registration checks it, and becomes the vendor's email. Every older unused claim
 * link is deleted with the new one written, so a link at a wrong address stops working at once.
 */
export async function resendClaimLink(adminId: string, vendorId: string, input: { email?: unknown }): Promise<Result<{ email: string; expiresAt: Date }>> {
  const vendor = await prisma.vendor.findUnique({
    where: { id: vendorId },
    select: { id: true, name: true, email: true, phone: true, isPlatform: true, bannedAt: true, shops: { orderBy: { createdAt: 'asc' }, take: 1, select: { name: true } } },
  })
  if (!vendor) return fail('Not found', 404)
  const target = claimLinkEmail(input.email, vendor.email)
  if (!target.ok) return fail(target.error)
  // A refusal known before the lock is answered before the blacklist is asked; it is decided again below.
  const early = canResendClaim({ isPlatform: vendor.isPlatform, banned: Boolean(vendor.bannedAt) }, 0)
  if (!early.ok) return fail(early.error, 409)

  if (target.changed) {
    const existing = await prisma.profile.findFirst({ where: { email: { equals: target.email, mode: 'insensitive' } }, select: { phone: true } })
    if (await isIdentityBlocked(identitiesOf({ phones: [existing?.phone ?? null], emails: [target.email] }))) return fail(IDENTITY_MATCH_ADMIN, 409)
  }

  const claim = newInviteToken()
  class Refused extends Error {}
  const refusal = await prisma.$transaction(async tx => {
    // The same lock acceptInvite takes before it counts owners: a claim being accepted right now
    // finishes first and is seen here, or waits and then finds its link deleted.
    const rows = await tx.$queryRaw<{ banned: boolean }[]>`SELECT banned_at IS NOT NULL AS banned FROM vendors WHERE id = ${vendorId} FOR UPDATE`
    if (!rows.length) throw new Refused('Not found')
    const owners = await tx.vendorMember.count({ where: { vendorId, isOwner: true } })
    const verdict = canResendClaim({ isPlatform: vendor.isPlatform, banned: rows[0].banned }, owners)
    if (!verdict.ok) throw new Refused(verdict.error)
    await tx.vendorInvite.deleteMany({ where: { vendorId, asOwner: true, acceptedAt: null } })
    await tx.vendorInvite.create({
      data: { vendorId, email: target.email, grants: [], asOwner: true, tokenHash: claim.tokenHash, invitedBy: adminId, expiresAt: claim.expiresAt },
    })
    if (target.changed) await tx.vendor.update({ where: { id: vendorId }, data: { email: target.email } })
    return null
  }).catch((e: unknown) => {
    if (e instanceof Refused) return e.message
    throw e
  })
  if (refusal) return fail(refusal, refusal === 'Not found' ? 404 : 409)

  await sendOwnerInviteEmail({ email: target.email, token: claim.token, vendorName: vendor.name, shopName: vendor.shops[0]?.name ?? vendor.name })
  return { ok: true, data: { email: target.email, expiresAt: claim.expiresAt } }
}

/**
 * POST /api/admin/vendors/[id]/shops: another shop for an existing seller, made exactly as the
 * seller's own "Add shop" makes it. A banned seller gets none until the ban is lifted; the vendor
 * row is locked first, as createShop does, so a ban committed meanwhile is seen.
 */
export async function addShopForVendor(vendorId: string, input: { name?: unknown; phone?: unknown; pickupAddress?: unknown }): Promise<Result<{ id: string; slug: string; name: string }>> {
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 80) : ''
  const problem = shopNameProblem(name)
  if (problem) return fail(problem)
  const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { id: true, isPlatform: true, bannedAt: true } })
  if (!vendor) return fail('Not found', 404)
  if (vendor.bannedAt) return fail(LIFT_SELLER_BAN_FIRST, 409)

  const BANNED = 'banned'
  const shop = await withSlugRetry(() => prisma.$transaction(async tx => {
    const open = await tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok FROM vendors WHERE id = ${vendorId} AND banned_at IS NULL FOR UPDATE`
    if (open.length === 0) return BANNED
    return insertShop(tx, vendorId, { name, phone: input.phone, pickupAddress: input.pickupAddress, isPlatform: vendor.isPlatform })
  }))
  if (shop === undefined) return fail(SLUG_RACE, 409)
  if (shop === BANNED) return fail(LIFT_SELLER_BAN_FIRST, 409)
  return { ok: true, data: { id: shop.id, slug: shop.slug, name } }
}
