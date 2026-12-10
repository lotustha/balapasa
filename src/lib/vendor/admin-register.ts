// The platform admin registering a seller directly (Vendors, "Register vendor"), and adding a shop
// to an existing seller. The seller skips the application: the vendor is ACTIVE at once with its
// first shop, and the owner gets an emailed claim link (an invite with asOwner). Until someone
// claims it the vendor has no members, so nobody can enter its panel; notices meant for its owners
// go to the claim link's address (ownerEmails in vendor-orders/admin.ts).
// Every function here is called behind requireRole('ADMIN').
import { prisma } from '@/lib/prisma'
import { checkRegistration, registrationIdentities } from '@/lib/vendor/team-rules'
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
