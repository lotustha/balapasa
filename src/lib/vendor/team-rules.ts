// Rules for a vendor's team, invites and applications. Pure and import-free; the database work
// around them is in team.ts and apply.ts.

type Verdict = { ok: true } | { ok: false; error: string }

export const OWNER_ERROR = 'A vendor needs at least one owner'

interface Seat { id: string; isOwner: boolean }

const ownersWithout = (members: Seat[], id: string) => members.filter(m => m.isOwner && m.id !== id).length

export function canChangeOwner(members: Seat[], targetId: string, makeOwner: boolean): Verdict {
  if (!members.some(m => m.id === targetId)) return { ok: false, error: 'No such team member' }
  if (!makeOwner && ownersWithout(members, targetId) === 0) return { ok: false, error: OWNER_ERROR }
  return { ok: true }
}

export function canRemoveMember(members: Seat[], targetId: string): Verdict {
  const target = members.find(m => m.id === targetId)
  if (!target) return { ok: false, error: 'No such team member' }
  if (target.isOwner && ownersWithout(members, targetId) === 0) return { ok: false, error: OWNER_ERROR }
  return { ok: true }
}

/**
 * The platform's own vendor is owned by whoever is a platform admin, never by a stored row: that
 * is what makes ownership end the moment admin rights do.
 */
export function canGrantOwnership(vendor: { isPlatform: boolean }): Verdict {
  return vendor.isPlatform ? { ok: false, error: 'Owners of this account are the platform admins' } : { ok: true }
}

export interface Grant { shopId: string | null; role: 'MANAGER' | 'PACKER' }

/**
 * What an invite or a role change may grant: MANAGER or PACKER on shops of this vendor, or on all
 * of them (shopId null). Never ownership, never another vendor's shop. null when anything is off.
 */
export function validGrants(grants: unknown, vendorShopIds: string[]): Grant[] | null {
  if (!Array.isArray(grants) || grants.length === 0) return null
  const out: Grant[] = []
  const seen = new Set<string>()
  for (const g of grants) {
    if (!g || typeof g !== 'object') return null
    const { shopId, role } = g as { shopId?: unknown; role?: unknown }
    if (role !== 'MANAGER' && role !== 'PACKER') return null
    if (shopId !== null && (typeof shopId !== 'string' || !vendorShopIds.includes(shopId))) return null
    const key = shopId ?? '*'
    if (seen.has(key)) return null
    seen.add(key)
    out.push({ shopId: shopId as string | null, role })
  }
  return out
}

export function inviteMatches(
  invite: { email: string; expiresAt: Date; acceptedAt: Date | null }, sessionEmail: string, now: Date,
): Verdict {
  if (invite.acceptedAt) return { ok: false, error: 'This invite has already been used' }
  if (invite.expiresAt.getTime() <= now.getTime()) return { ok: false, error: 'This invite has expired' }
  if (invite.email.trim().toLowerCase() !== sessionEmail.trim().toLowerCase()) {
    return { ok: false, error: 'This invite was sent to a different email address' }
  }
  return { ok: true }
}

export interface Application { name: string; contactName: string; phone: string; email: string; pan: string }

const FIELDS: [keyof Application, string, number][] = [
  ['name', 'Business name', 80], ['contactName', 'Contact name', 80], ['phone', 'Phone number', 30],
  ['email', 'Email', 120], ['pan', 'PAN number', 30],
]

export function validApplication(input: unknown): { ok: true; data: Application } | { ok: false; error: string } {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const data = {} as Application
  for (const [key, label, max] of FIELDS) {
    const value = typeof src[key] === 'string' ? (src[key] as string).trim().slice(0, max) : ''
    if (!value) return { ok: false, error: `${label} is required` }
    data[key] = value
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return { ok: false, error: 'Enter a valid email address' }
  if (data.phone.replace(/\D/g, '').length < 7) return { ok: false, error: 'Enter a valid phone number' }
  return { ok: true, data }
}
