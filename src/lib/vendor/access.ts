// Who may do what in the vendor panel. Pure and import-free: the rules live here, the database
// lookups that feed them live in context.ts. Every check is written against an ability, never a
// role name, so custom roles can be added later without touching the callers.
//
// Shop-scoped abilities are held per shop. Vendor-wide abilities belong to owners only.

export type Ability =
  | 'orders.view' | 'synclog.view' | 'shop.edit' | 'daraz.connect' | 'catalog.view' // per shop
  | 'catalog.edit'                                                 // per shop: the seller's own products (products.edit)
  | 'siteorders.fulfil' | 'siteorders.manage' | 'money.view' | 'courier.manage'    // per shop (website orders)
  | 'shops.manage' | 'team.manage' | 'account.manage'              // vendor-wide, owners only
  | 'credit.view' | 'credit.topup' | 'promo.manage'                // vendor-wide, owners only

export type ShopRoleName = 'MANAGER' | 'PACKER'
export type VendorStatusName = 'PENDING' | 'ACTIVE' | 'REJECTED' | 'SUSPENDED'
export type ShopStatusName = 'ACTIVE' | 'PAUSED' | 'ARCHIVED'

export const VENDOR_WIDE: ReadonlySet<Ability> = new Set<Ability>([
  'shops.manage', 'team.manage', 'account.manage', 'credit.view', 'credit.topup', 'promo.manage',
])

/** What a banned shop (or every shop of a banned seller) keeps: it can be looked at, never changed. */
export const VIEW_ABILITIES: ReadonlySet<Ability> = new Set<Ability>(['orders.view', 'synclog.view', 'catalog.view'])

/**
 * ACTIVE, or SUSPENDED and banned, so the panel can show the ban read-only. A missing ban
 * column counts as no ban. A copy of blacklist.ts's rule (this file imports nothing); an
 * agreement test holds the two equal.
 */
export function vendorMayEnter(v: { status: string; bannedAt?: Date | null }): boolean {
  return v.status === 'ACTIVE' || (v.status === 'SUSPENDED' && v.bannedAt != null)
}

const BY_ROLE: Record<'OWNER' | ShopRoleName, ReadonlySet<Ability>> = {
  OWNER: new Set<Ability>([
    'orders.view', 'synclog.view', 'shop.edit', 'daraz.connect', 'catalog.view', 'catalog.edit',
    'siteorders.fulfil', 'siteorders.manage', 'money.view', 'courier.manage',
    'shops.manage', 'team.manage', 'account.manage', 'credit.view', 'credit.topup', 'promo.manage',
  ]),
  MANAGER: new Set<Ability>(['orders.view', 'synclog.view', 'shop.edit', 'catalog.view', 'catalog.edit', 'siteorders.fulfil', 'siteorders.manage', 'money.view']),
  PACKER: new Set<Ability>(['orders.view', 'siteorders.fulfil']),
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
  /** Set while an active seller ban names this vendor. */
  bannedAt?: Date | null
  /** bannedAt: set while an active shop ban names the shop. */
  shops: { id: string; status: ShopStatusName; bannedAt?: Date | null }[]
}

export interface VendorAccess {
  profileId: string
  vendorId: string
  vendorName: string
  vendorStatus: VendorStatusName
  isOwner: boolean
  isPlatform: boolean
  /** Every non-archived shop the caller has any ability on. Banned shops stay here, so the panel can show the ban. */
  shopIds: string[]
  /** The vendor is seller-banned: vendor-wide abilities are off and every shop is view-only. */
  vendorBanned: boolean
  /** Shops of shopIds that are banned (all of them under a seller ban). Only VIEW_ABILITIES hold there. */
  bannedShopIds: string[]
  otherVendors: { id: string; name: string }[]
  /** A shop ability with no shopId asks "on at least one shop?". Always false unless the vendor may enter (vendorMayEnter), except credit.view, which a suspended or banned vendor's owner keeps. */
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
  const active = vendorMayEnter(vendor)
  // Prepaid credit is the vendor's own money: the owner of a suspended vendor, and of a banned
  // one, keeps reading it and may ask for it back. Nothing else opens for them.
  const creditOwner = seat.isOwner && (vendor.status === 'ACTIVE' || vendor.status === 'SUSPENDED')
  const vendorBanned = vendor.bannedAt != null
  const banned = new Set(vendor.shops.filter(s => vendorBanned || s.bannedAt != null).map(s => s.id))

  const liveShops = vendor.shops.filter(s => s.status !== 'ARCHIVED').map(s => s.id)
  const perShop = new Map<string, Set<Ability>>()
  for (const shopId of liveShops) {
    const abilities = new Set<Ability>()
    if (seat.isOwner) for (const a of abilitiesFor('OWNER')) if (!VENDOR_WIDE.has(a)) abilities.add(a)
    for (const r of seat.shopRoles) {
      if (r.shopId === null || r.shopId === shopId) for (const a of abilitiesFor(r.role)) abilities.add(a)
    }
    // A banned shop keeps only what its roles gave it to look at.
    if (banned.has(shopId)) for (const a of [...abilities]) if (!VIEW_ABILITIES.has(a)) abilities.delete(a)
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
    vendorBanned,
    bannedShopIds: liveShops.filter(id => perShop.has(id) && banned.has(id)),
    otherVendors: mine.filter(v => v.id !== vendor.id).map(v => ({ id: v.id, name: v.name })),
    can(ability, shopId) {
      if (ability === 'credit.view') return creditOwner
      if (!active) return false
      if (VENDOR_WIDE.has(ability)) return seat.isOwner && !vendorBanned
      if (shopId === undefined) return shopsWith(ability).length > 0
      return perShop.get(shopId)?.has(ability) ?? false
    },
    shopsWith,
  }
}
