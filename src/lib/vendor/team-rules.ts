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

export const ALREADY_OWNED = 'This seller account already has an owner'

/**
 * Whether an owner claim link may make its holder the owner. Never on the platform's own vendor,
 * and only while the vendor has no owner: the link is the first owner's way in, not a second one.
 * `ownerCount` must be read under a lock on the vendor row, so two links cannot both find none.
 */
export function canClaimOwnership(vendor: { isPlatform: boolean }, ownerCount: number): Verdict {
  const platform = canGrantOwnership(vendor)
  if (!platform.ok) return platform
  return ownerCount > 0 ? { ok: false, error: ALREADY_OWNED } : { ok: true }
}

/**
 * The address a new owner claim link goes to (the admin's "Resend claim link"): a corrected one when
 * the admin types it, else the vendor's own email. Lowercased, as registration stores it, because
 * the link is matched against the address its holder signs in with.
 */
export function claimLinkEmail(input: unknown, vendorEmail: string): { ok: true; email: string; changed: boolean } | { ok: false; error: string } {
  const typed = typeof input === 'string' ? input.trim().slice(0, 120).toLowerCase() : ''
  const current = vendorEmail.trim().toLowerCase()
  const email = typed || current
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'Enter a valid email address' }
  return { ok: true, email, changed: email !== current }
}

/**
 * Whether the admin may send a seller a new owner claim link: the same rule as claiming one (never the
 * platform's vendor, never once an owner exists), and not while the seller is banned, since the
 * claim would open the panel of an account that is shut. `ownerCount` is read under the vendor lock.
 */
export function canResendClaim(vendor: { isPlatform: boolean; banned: boolean }, ownerCount: number): Verdict {
  const claim = canClaimOwnership(vendor, ownerCount)
  if (!claim.ok) return claim
  return vendor.banned ? { ok: false, error: 'Lift the seller ban first.' } : { ok: true }
}

/**
 * Who gets a notice meant for a vendor's owners: its owners; with none (an admin-registered vendor
 * nobody has claimed yet), the address its claim link went to; with no such link either, the
 * platform's own notification address. Empty for the platform's own vendor, whose owners are the
 * admins and who has never been mailed as a seller.
 */
export function ownerRecipients(m: { isPlatform: boolean; owners: string[]; claimEmail: string | null; adminEmail: string | null }): string[] {
  if (m.isPlatform) return [...m.owners]
  if (m.owners.length) return [...m.owners]
  const fallback = (m.claimEmail ?? '').trim() || (m.adminEmail ?? '').trim()
  return fallback ? [fallback] : []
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

export interface FirstShop { name: string; phone: string; pickupAddress: string }
export interface Registration { vendor: Application; shop: FirstShop }

/**
 * The admin's "Register vendor" form: the same business details an application asks for, plus the
 * first shop. The shop's name is the business name unless one is given; its phone is the business
 * phone unless one is given. `nameProblem` is shopNameProblem (slug.ts), passed in so this stays
 * import-free. The email is lowercased: the claim link is matched against it.
 */
export function checkRegistration(input: unknown, nameProblem: (name: string) => string | null):
  { ok: true; data: Registration } | { ok: false; error: string } {
  const app = validApplication(input)
  if (!app.ok) return app
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const text = (key: string, max: number) => (typeof src[key] === 'string' ? (src[key] as string).trim().slice(0, max) : '')
  const shop: FirstShop = {
    name: text('shopName', 80) || app.data.name.slice(0, 80),
    phone: text('shopPhone', 30) || app.data.phone,
    pickupAddress: text('pickupAddress', 500),
  }
  const problem = nameProblem(shop.name)
  if (problem) return { ok: false, error: problem }
  return { ok: true, data: { vendor: { ...app.data, email: app.data.email.toLowerCase() }, shop } }
}

/** The details a registration is checked against the blacklist with: the business's, and those of an account already using its email. */
export function registrationIdentities(r: Registration, existingProfile: { phone: string | null } | null) {
  return { phones: [r.vendor.phone, r.shop.phone, existingProfile?.phone ?? null], emails: [r.vendor.email], pans: [r.vendor.pan] }
}
