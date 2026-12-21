// The one way vendor pages and /api/vendor routes learn who is asking. It reads the session,
// then looks membership up in the database on every request: nothing about vendors is kept in the
// JWT, so removing a member, suspending a vendor or demoting an admin takes effect immediately.
import { cookies } from 'next/headers'
import { prisma } from '@/lib/prisma'
import { getCurrentUser, type AuthPayload } from '@/lib/auth'
import { resolveAccess, vendorMayEnter, type Ability, type VendorAccess, type VendorInput } from '@/lib/vendor/access'

import { notFound } from '@/lib/vendor/http'
import { LOCKED_SENTENCE, type FeatureKey } from '@/lib/vendor/features'
import { shopFeatures } from '@/lib/vendor/features-store'

/** Which vendor a member of several is working in. Ignored unless they belong to it. */
export const VENDOR_COOKIE = 'vendor-id'

export async function accessForProfile(profileId: string, wantedVendorId?: string | null): Promise<VendorAccess | null> {
  const [profile, memberships] = await Promise.all([
    // The role is read here, not from the session: a demoted admin's token still says ADMIN.
    prisma.profile.findUnique({ where: { id: profileId }, select: { role: true } }),
    prisma.vendorMember.findMany({ where: { profileId }, include: { roles: true } }),
  ])
  if (!profile) return null

  const vendorRows = await prisma.vendor.findMany({
    where: {
      OR: [
        { id: { in: memberships.map(m => m.vendorId) } },
        ...(profile.role === 'ADMIN' ? [{ isPlatform: true }] : []),
      ],
    },
    // banned_at of the vendor and its shops: a ban leaves the panel view-only (access.ts).
    select: { id: true, name: true, status: true, isPlatform: true, bannedAt: true, shops: { select: { id: true, status: true, bannedAt: true } } },
  })
  const vendors: VendorInput[] = vendorRows

  return resolveAccess({
    profileId,
    platformRole: profile.role,
    memberships: memberships.map(m => ({
      vendorId: m.vendorId,
      isOwner: m.isOwner,
      shopRoles: m.roles.map(r => ({ shopId: r.shopId, role: r.role })),
    })),
    vendors,
    wantedVendorId,
  })
}

export async function getVendorAccess(): Promise<{ user: AuthPayload; access: VendorAccess | null } | null> {
  const user = await getCurrentUser()
  if (!user) return null
  const wanted = (await cookies()).get(VENDOR_COOKIE)?.value ?? null
  return { user, access: await accessForProfile(user.sub, wanted) }
}

const deny = (status: number, body: Record<string, unknown>) => Response.json(body, { status })

/**
 * Gate for a vendor API route. With no ability it only requires an active vendor membership (or a
 * suspended one under a seller ban, which may look but not change anything);
 * with one, the caller must hold it (on that shop, when a shop is named).
 */
export async function requireVendor(ability?: Ability, shopId?: string):
  Promise<{ user: AuthPayload; access: VendorAccess } | { error: Response }> {
  const found = await getVendorAccess()
  if (!found) return { error: deny(401, { error: 'Not authenticated' }) }
  const { user, access } = found
  if (!access) return { error: deny(403, { error: 'No vendor access' }) }
  if (!vendorMayEnter({ status: access.vendorStatus, bannedAt: access.vendorBanned ? new Date(0) : null })) return { error: deny(403, { error: 'Vendor is not active', status: access.vendorStatus }) }
  if (ability && !access.can(ability, shopId)) return { error: deny(403, { error: 'Forbidden' }) }
  return { user, access }
}

/**
 * Gate for a route that serves a switchable feature of one shop. Call it after requireVendor. A
 * shop the caller cannot see is 404, the same answer as no such shop, so another seller's
 * switches are never revealed; a feature that is off is 403 with the locked sentence.
 */
export async function requireShopFeature(access: VendorAccess, shopId: string, key: FeatureKey):
  Promise<{ ok: true } | { error: Response }> {
  // The rule of getShop: a shop the caller holds nothing on, or any shop of a vendor that is not active.
  if (!access.can('orders.view', shopId)) return { error: notFound() }
  const features = await shopFeatures(shopId)
  if (!features) return { error: notFound() }
  if (!features[key]) return { error: deny(403, { error: LOCKED_SENTENCE, feature: key, locked: true }) }
  return { ok: true }
}

/**
 * The credit page's gate: requireVendor's checks, except that a SUSPENDED vendor's OWNER passes,
 * so the only page that shows their money (and lets them ask for it back) stays open to them.
 * Used by exactly GET /api/vendor/credit, GET /api/vendor/credit/entries, GET / POST
 * /api/vendor/credit/withdrawals and DELETE /api/vendor/credit/withdrawals/[id] (access.test.mjs
 * fails when any other route names it).
 * The caller must hold credit.view: an owner only, never a manager or a packer.
 */
export async function requireVendorOwnerForCredit():
  Promise<{ user: AuthPayload; access: VendorAccess } | { error: Response }> {
  const found = await getVendorAccess()
  if (!found) return { error: deny(401, { error: 'Not authenticated' }) }
  const { user, access } = found
  if (!access) return { error: deny(403, { error: 'No vendor access' }) }
  const suspendedOwner = access.vendorStatus === 'SUSPENDED' && access.isOwner
  if (!suspendedOwner && !vendorMayEnter({ status: access.vendorStatus, bannedAt: access.vendorBanned ? new Date(0) : null })) {
    return { error: deny(403, { error: 'Vendor is not active', status: access.vendorStatus }) }
  }
  // The platform vendor has no credit at all: not found, for every member alike.
  if (access.isPlatform) return { error: deny(404, { error: 'Not found' }) }
  if (!access.can('credit.view')) return { error: deny(403, { error: 'Forbidden' }) }
  return { user, access }
}
