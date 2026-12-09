// A vendor's team: members, their role per shop, and invites. Every function that acts for a
// vendor takes the caller's VendorAccess and needs 'team.manage' (owners only); rows are always
// filtered by access.vendorId, so a member or invite id from another vendor finds nothing.
import { createHash, randomBytes } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import type { VendorAccess } from '@/lib/vendor/access'
import { canChangeOwner, canClaimOwnership, canGrantOwnership, canRemoveMember, inviteMatches, validGrants, type Grant } from '@/lib/vendor/team-rules'
import { sendInviteEmail } from '@/lib/vendor/emails'
import { isIdentityBlocked } from '@/lib/catalog/blacklist-store'
import { IDENTITY_REFUSAL_INVITE, identitiesOf } from '@/lib/catalog/blacklist'

const INVITE_DAYS = 7
const hash = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * A new invite link: the token for the email, the hash that is stored, and its expiry. Shared with
 * the admin's registration (admin-register.ts), so an owner's claim link is made like any invite.
 */
export function newInviteToken(now = Date.now()): { token: string; tokenHash: string; expiresAt: Date } {
  const token = randomBytes(32).toString('hex')
  return { token, tokenHash: hash(token), expiresAt: new Date(now + INVITE_DAYS * 86_400_000) }
}

type Result<T> = { ok: true; data: T } | { ok: false; error: string; status: number }
const fail = (error: string, status = 400) => ({ ok: false as const, error, status })
const FORBIDDEN = fail('Forbidden', 403)

async function vendorShops(vendorId: string) {
  return prisma.shop.findMany({ where: { vendorId, status: { not: 'ARCHIVED' } }, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } })
}

/** "Manager of TrendWave, Packer of Bala Pasa" / "Manager of all shops", for emails and the invite page. */
export function describeGrants(grants: Grant[], shops: { id: string; name: string }[]): string {
  const title = (role: string) => role.charAt(0) + role.slice(1).toLowerCase()
  return grants.map(g => `${title(g.role)} of ${g.shopId === null ? 'all shops' : shops.find(s => s.id === g.shopId)?.name ?? 'a shop'}`).join(', ')
}

export async function listTeam(access: VendorAccess) {
  if (!access.can('team.manage')) return null
  const [members, invites, shops] = await Promise.all([
    prisma.vendorMember.findMany({ where: { vendorId: access.vendorId }, include: { roles: true }, orderBy: { createdAt: 'asc' } }),
    prisma.vendorInvite.findMany({
      where: { vendorId: access.vendorId, acceptedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, email: true, grants: true, expiresAt: true, createdAt: true }, orderBy: { createdAt: 'desc' },
    }),
    vendorShops(access.vendorId),
  ])
  const profiles = await prisma.profile.findMany({
    where: { OR: [{ id: { in: members.map(m => m.profileId) } }, ...(access.isPlatform ? [{ role: 'ADMIN' as const }] : [])] },
    select: { id: true, name: true, email: true, role: true },
  })
  const byId = new Map(profiles.map(pr => [pr.id, pr]))
  const rows = members.map(m => ({
    id: m.id, profileId: m.profileId, isOwner: m.isOwner, isYou: m.profileId === access.profileId, viaAdmin: false,
    name: byId.get(m.profileId)?.name ?? null, email: byId.get(m.profileId)?.email ?? '',
    grants: m.roles.map(r => ({ shopId: r.shopId, role: r.role })),
  }))
  // The platform's own vendor is owned by whoever is a platform admin; they have no membership row.
  const admins = access.isPlatform
    ? profiles.filter(pr => pr.role === 'ADMIN' && !members.some(m => m.profileId === pr.id)).map(pr => ({
      id: `admin:${pr.id}`, profileId: pr.id, isOwner: true, isYou: pr.id === access.profileId, viaAdmin: true,
      name: pr.name, email: pr.email, grants: [] as Grant[],
    }))
    : []
  return { members: [...admins, ...rows], invites, shops }
}

export async function createInvite(access: VendorAccess, input: { email?: unknown; grants?: unknown }): Promise<Result<{ id: string }>> {
  if (!access.can('team.manage')) return FORBIDDEN
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : ''
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Enter a valid email address')
  const shops = await vendorShops(access.vendorId)
  const grants = validGrants(input.grants, shops.map(s => s.id))
  if (!grants) return fail('Choose a role for at least one shop')

  const existing = await prisma.profile.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } })
  if (existing && await prisma.vendorMember.findFirst({ where: { vendorId: access.vendorId, profileId: existing.id }, select: { id: true } })) {
    return fail('This person is already on your team', 409)
  }

  const { token, tokenHash, expiresAt } = newInviteToken()
  // A newer invite replaces an unanswered older one for the same address. In order, in one
  // transaction: run side by side, the delete could remove the invite just created.
  const [, invite] = await prisma.$transaction([
    prisma.vendorInvite.deleteMany({ where: { vendorId: access.vendorId, email, acceptedAt: null } }),
    prisma.vendorInvite.create({
      data: { vendorId: access.vendorId, email, grants: grants as object[], tokenHash, invitedBy: access.profileId, expiresAt },
      select: { id: true },
    }),
  ])
  const inviter = await prisma.profile.findUnique({ where: { id: access.profileId }, select: { name: true, email: true } })
  await sendInviteEmail({
    email, token, vendorName: access.vendorName, inviterName: inviter?.name || inviter?.email || 'The owner', roles: describeGrants(grants, shops),
  })
  return { ok: true, data: invite }
}

export async function cancelInvite(access: VendorAccess, inviteId: string): Promise<Result<null>> {
  if (!access.can('team.manage')) return FORBIDDEN
  const r = await prisma.vendorInvite.deleteMany({ where: { id: inviteId, vendorId: access.vendorId, acceptedAt: null } })
  return r.count ? { ok: true, data: null } : fail('No such invite', 404)
}

export async function updateMember(access: VendorAccess, memberId: string, input: { grants?: unknown; isOwner?: unknown }): Promise<Result<null>> {
  if (!access.can('team.manage')) return FORBIDDEN
  const members = await prisma.vendorMember.findMany({ where: { vendorId: access.vendorId }, select: { id: true, isOwner: true } })
  if (!members.some(m => m.id === memberId)) return fail('No such team member', 404)

  let grants: Grant[] | null | undefined
  if (input.grants !== undefined) {
    // An empty list is allowed here (an owner needs no shop roles); anything else must be valid.
    grants = Array.isArray(input.grants) && input.grants.length === 0 ? [] : validGrants(input.grants, (await vendorShops(access.vendorId)).map(s => s.id))
    if (!grants) return fail('Choose a role for at least one shop')
  }
  if (input.isOwner !== undefined) {
    if (typeof input.isOwner !== 'boolean') return fail('isOwner must be true or false')
    if (input.isOwner) {
      const allowed = canGrantOwnership({ isPlatform: access.isPlatform })
      if (!allowed.ok) return fail(allowed.error, 409)
    }
    // On the platform's own vendor the admins are owners without rows, so a row owner may always step down.
    const verdict = access.isPlatform && !input.isOwner ? { ok: true as const } : canChangeOwner(members, memberId, input.isOwner)
    if (!verdict.ok) return fail(verdict.error, 409)
  }

  await prisma.$transaction(async tx => {
    if (typeof input.isOwner === 'boolean') await tx.vendorMember.update({ where: { id: memberId }, data: { isOwner: input.isOwner } })
    if (grants) {
      await tx.shopRole.deleteMany({ where: { memberId } })
      if (grants.length) await tx.shopRole.createMany({ data: grants.map(g => ({ memberId, shopId: g.shopId, role: g.role })) })
    }
  })
  return { ok: true, data: null }
}

export async function removeMember(access: VendorAccess, memberId: string): Promise<Result<null>> {
  if (!access.can('team.manage')) return FORBIDDEN
  const members = await prisma.vendorMember.findMany({ where: { vendorId: access.vendorId }, select: { id: true, isOwner: true } })
  if (!members.some(m => m.id === memberId)) return fail('No such team member', 404)
  const verdict = access.isPlatform ? { ok: true as const } : canRemoveMember(members, memberId)
  if (!verdict.ok) return fail(verdict.error, 409)
  await prisma.vendorMember.deleteMany({ where: { id: memberId, vendorId: access.vendorId } })
  return { ok: true, data: null }
}

// ── Invites, from the invitee's side ────────────────────────────────────────

async function inviteByToken(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null
  return prisma.vendorInvite.findUnique({ where: { tokenHash: hash(token) }, include: { vendor: { select: { id: true, name: true, status: true, isPlatform: true } } } })
}

/** What the invite page shows before the visitor accepts. Holding the token is the permission. */
export async function previewInvite(token: string) {
  const invite = await inviteByToken(token)
  if (!invite) return null
  const shops = await vendorShops(invite.vendorId)
  return {
    vendorName: invite.vendor.name, email: invite.email, asOwner: invite.asOwner,
    // An owner's claim link grants no shop roles: the owner may do everything in every shop.
    roles: invite.asOwner ? 'Owner' : describeGrants(invite.grants as unknown as Grant[], shops),
    used: Boolean(invite.acceptedAt), expired: invite.expiresAt.getTime() <= Date.now(),
  }
}

export async function acceptInvite(profileId: string, token: string): Promise<Result<{ vendorId: string }>> {
  const invite = await inviteByToken(token)
  if (!invite) return fail('This invite link is not valid', 404)
  // The address comes from the profile row, not the session token, which can be days old.
  const profile = await prisma.profile.findUnique({ where: { id: profileId }, select: { email: true, phone: true } })
  if (!profile) return fail('Not authenticated', 401)
  const verdict = inviteMatches(invite, profile.email, new Date())
  if (!verdict.ok) return fail(verdict.error, 409)
  // A blacklisted seller cannot come back as another vendor's member. Same sentence for every detail.
  if (await isIdentityBlocked(identitiesOf({ phones: [profile.phone], emails: [profile.email] }))) return fail(IDENTITY_REFUSAL_INVITE, 403)

  // An owner's claim link (admin registration) is refused up front on the platform's own vendor;
  // whether an owner exists already is decided again inside the transaction, under the lock.
  if (invite.asOwner) {
    const platform = canGrantOwnership({ isPlatform: invite.vendor.isPlatform })
    if (!platform.ok) return fail(platform.error, 409)
  }

  // Shops may have been removed since the invite was written: grant only what still exists.
  // An owner gets no shop roles: ownership already covers every shop.
  const live = new Set((await vendorShops(invite.vendorId)).map(s => s.id))
  const grants = invite.asOwner ? [] : (invite.grants as unknown as Grant[]).filter(g => g.shopId === null || live.has(g.shopId))

  const USED = 'This invite has already been used'
  class Refused extends Error {}
  const refusal = await prisma.$transaction(async tx => {
    if (invite.asOwner) {
      // The vendor row is locked before the owners are counted: two claim links accepted at the
      // same moment wait for each other, and the second finds the first one's owner.
      await tx.$queryRaw`SELECT 1 FROM vendors WHERE id = ${invite.vendorId} FOR UPDATE`
      const owners = await tx.vendorMember.count({ where: { vendorId: invite.vendorId, isOwner: true } })
      const verdict = canClaimOwnership({ isPlatform: invite.vendor.isPlatform }, owners)
      if (!verdict.ok) throw new Refused(verdict.error)
    }
    // Claiming the invite and creating the membership succeed or fail together; the WHERE makes a
    // second, simultaneous accept find nothing to claim.
    const claimed = await tx.vendorInvite.updateMany({ where: { id: invite.id, acceptedAt: null }, data: { acceptedAt: new Date() } })
    if (!claimed.count) throw new Refused(USED)
    const member = await tx.vendorMember.upsert({
      where: { vendorId_profileId: { vendorId: invite.vendorId, profileId } },
      create: { vendorId: invite.vendorId, profileId, ...(invite.asOwner ? { isOwner: true } : {}) },
      update: invite.asOwner ? { isOwner: true } : {},
    })
    await tx.shopRole.deleteMany({ where: { memberId: member.id } })
    if (grants.length) await tx.shopRole.createMany({ data: grants.map(g => ({ memberId: member.id, shopId: g.shopId, role: g.role })) })
    return null
  }).catch((e: unknown) => {
    if (e instanceof Refused) return e.message
    throw e
  })
  if (refusal) return fail(refusal, 409)
  return { ok: true, data: { vendorId: invite.vendorId } }
}
