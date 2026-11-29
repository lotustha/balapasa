// Who may do what in the vendor panel. Pure and import-free: the rules live here, the database
// lookups that feed them live in context.ts. Every check is written against an ability, never a
// role name, so custom roles can be added later without touching the callers.
//
// Shop-scoped abilities are held per shop. Vendor-wide abilities belong to owners only.

export type Ability =
  | 'orders.view' | 'synclog.view' | 'shop.edit' | 'daraz.connect' | 'catalog.view' // per shop
  | 'shops.manage' | 'team.manage' | 'account.manage'              // vendor-wide, owners only

export type ShopRoleName = 'MANAGER' | 'PACKER'
export type VendorStatusName = 'PENDING' | 'ACTIVE' | 'REJECTED' | 'SUSPENDED'
export type ShopStatusName = 'ACTIVE' | 'PAUSED' | 'ARCHIVED'

export const VENDOR_WIDE: ReadonlySet<Ability> = new Set<Ability>(['shops.manage', 'team.manage', 'account.manage'])

const BY_ROLE: Record<'OWNER' | ShopRoleName, ReadonlySet<Ability>> = {
  OWNER: new Set<Ability>(['orders.view', 'synclog.view', 'shop.edit', 'daraz.connect', 'catalog.view', 'shops.manage', 'team.manage', 'account.manage']),
  MANAGER: new Set<Ability>(['orders.view', 'synclog.view', 'shop.edit', 'catalog.view']),
  PACKER: new Set<Ability>(['orders.view']),
}

export function abilitiesFor(role: 'OWNER' | ShopRoleName): ReadonlySet<Ability> {
  return BY_ROLE[role] ?? new Set<Ability>()
}

export interface MembershipInput {
  vendorId: string
  isOwner: boolean
  /** shopId null = every shop of the vendor, including ones added later. */
  shopRoles: { shopId: string | null; role: ShopRoleName }[]
}

export interface VendorInput {
  id: string
  name: string
  status: VendorStatusName
  isPlatform: boolean
  shops: { id: string; status: ShopStatusName }[]
}

export interface VendorAccess {
  profileId: string
  vendorId: string
  vendorName: string
  vendorStatus: VendorStatusName
  isOwner: boolean
  isPlatform: boolean
  /** Every non-archived shop the caller has any ability on. */
  shopIds: string[]
  otherVendors: { id: string; name: string }[]
  /** A shop ability with no shopId asks "on at least one shop?". Always false unless the vendor is active. */
  can(ability: Ability, shopId?: string): boolean
  shopsWith(ability: Ability): string[]
}

export interface ResolveInput {
  profileId: string
  /** Profile.role. Only ADMIN matters here: it owns the platform vendor without a membership row. */
  platformRole: string
  memberships: MembershipInput[]
  /** The vendors those memberships point at, plus the platform vendor when the caller is an admin. */
  vendors: VendorInput[]
  wantedVendorId?: string | null
}

export function resolveAccess(input: ResolveInput): VendorAccess | null {
  const byId = new Map(input.vendors.map(v => [v.id, v]))

  // What the caller is in each vendor they belong to.
  const seats = new Map<string, MembershipInput>()
  for (const m of input.memberships) if (byId.has(m.vendorId)) seats.set(m.vendorId, m)
  if (input.platformRole === 'ADMIN') {
    for (const v of input.vendors) if (v.isPlatform) seats.set(v.id, { vendorId: v.id, isOwner: true, shopRoles: [] })
  }
  if (seats.size === 0) return null

  const mine = [...seats.keys()].map(id => byId.get(id)!).sort((a, b) => a.name.localeCompare(b.name))
  const vendor = mine.find(v => v.id === input.wantedVendorId) ?? mine[0]
  const stored = seats.get(vendor.id)!
  // The platform's own vendor is owned by platform admins only. A stored owner row there (left
  // over, or written by mistake) must not outlive the admin role.
  const seat = vendor.isPlatform && input.platformRole !== 'ADMIN' ? { ...stored, isOwner: false } : stored
  const active = vendor.status === 'ACTIVE'

  const liveShops = vendor.shops.filter(s => s.status !== 'ARCHIVED').map(s => s.id)
  const perShop = new Map<string, Set<Ability>>()
  for (const shopId of liveShops) {
    const abilities = new Set<Ability>()
    if (seat.isOwner) for (const a of abilitiesFor('OWNER')) if (!VENDOR_WIDE.has(a)) abilities.add(a)
    for (const r of seat.shopRoles) {
      if (r.shopId === null || r.shopId === shopId) for (const a of abilitiesFor(r.role)) abilities.add(a)
    }
    if (abilities.size) perShop.set(shopId, abilities)
  }

  const shopsWith = (ability: Ability) =>
    active ? liveShops.filter(id => perShop.get(id)?.has(ability)) : []

  return {
    profileId: input.profileId,
    vendorId: vendor.id,
    vendorName: vendor.name,
    vendorStatus: vendor.status,
    isOwner: seat.isOwner,
    isPlatform: vendor.isPlatform,
    shopIds: liveShops.filter(id => perShop.has(id)),
    otherVendors: mine.filter(v => v.id !== vendor.id).map(v => ({ id: v.id, name: v.name })),
    can(ability, shopId) {
      if (!active) return false
      if (VENDOR_WIDE.has(ability)) return seat.isOwner
      if (shopId === undefined) return shopsWith(ability).length > 0
      return perShop.get(shopId)?.has(ability) ?? false
    },
    shopsWith,
  }
}
