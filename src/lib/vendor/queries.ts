// Every read and write of vendor data made on behalf of a vendor login. Each function takes the
// caller's VendorAccess first and builds its WHERE from it: nothing here fetches a shop, order or
// run by id alone, so a route cannot reach another vendor's rows by guessing an id.
//
// Functions return null (or an empty list) when the caller may not do the thing. Routes turn that
// into 403/404. The sealed Daraz token column is never selected here.
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { VendorAccess } from '@/lib/vendor/access'
import { shopSlug } from '@/lib/vendor/slug'

const PAGE_SIZE = 25
/** Words in a Daraz status that mean the order needs no more work. Same list as the admin Daraz page. */
export const CLOSED_WORDS = ['cancel', 'returned', 'failed', 'delivered', 'lost', 'damaged', 'shipped_back']
const closedFilter = (): Prisma.MarketplaceOrderWhereInput[] =>
  CLOSED_WORDS.map(word => ({ status: { contains: word, mode: 'insensitive' as const } }))

const connectionSelect = {
  status: true, accountName: true, sellerId: true, lastSyncAt: true, connectedAt: true, expiresAt: true,
} satisfies Prisma.DarazConnectionSelect

const shopSelect = {
  id: true, name: true, slug: true, logo: true, pickupAddress: true, phone: true, status: true, createdAt: true,
  connection: { select: connectionSelect },
} satisfies Prisma.ShopSelect

export type VendorShop = Prisma.ShopGetPayload<{ select: typeof shopSelect }> & {
  ordersToday: number
  ordersOpen: number
  abilities: { edit: boolean; connect: boolean; manage: boolean; syncLog: boolean }
}

async function withCounts(access: VendorAccess, shops: Prisma.ShopGetPayload<{ select: typeof shopSelect }>[]): Promise<VendorShop[]> {
  const ids = shops.map(s => s.id)
  const since = new Date(Date.now() - 86_400_000)
  const [today, open] = ids.length ? await Promise.all([
    prisma.marketplaceOrder.groupBy({ by: ['shopId'], where: { shopId: { in: ids }, placedAt: { gte: since } }, _count: true }),
    prisma.marketplaceOrder.groupBy({ by: ['shopId'], where: { shopId: { in: ids }, NOT: closedFilter() }, _count: true }),
  ]) : [[], []]
  const count = (rows: { shopId: string | null; _count: number }[], id: string) => rows.find(r => r.shopId === id)?._count ?? 0
  return shops.map(s => ({
    ...s,
    ordersToday: count(today, s.id),
    ordersOpen: count(open, s.id),
    abilities: {
      edit: access.can('shop.edit', s.id),
      connect: access.can('daraz.connect', s.id),
      manage: access.can('shops.manage'),
      syncLog: access.can('synclog.view', s.id),
    },
  }))
}

/** The caller's shops (never archived ones), oldest first. */
export async function listShops(access: VendorAccess): Promise<VendorShop[]> {
  const ids = access.shopsWith('orders.view')
  if (!ids.length) return []
  const shops = await prisma.shop.findMany({
    where: { id: { in: ids }, vendorId: access.vendorId }, select: shopSelect, orderBy: { createdAt: 'asc' },
  })
  return withCounts(access, shops)
}

export async function getShop(access: VendorAccess, shopId: string): Promise<VendorShop | null> {
  if (!access.can('orders.view', shopId)) return null
  const shop = await prisma.shop.findFirst({ where: { id: shopId, vendorId: access.vendorId }, select: shopSelect })
  return shop ? (await withCounts(access, [shop]))[0] : null
}

export interface ShopInput { name?: string; phone?: string | null; pickupAddress?: string | null; logo?: string | null }

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export async function createShop(access: VendorAccess, input: ShopInput): Promise<VendorShop | { error: string } | null> {
  if (!access.can('shops.manage')) return null
  const name = clean(input.name, 80)
  if (name.length < 2) return { error: 'Give the shop a name' }

  // The slug is checked against the table; a race with another insert is caught by the unique index.
  for (let attempt = 0; attempt < 3; attempt++) {
    const base = shopSlug(name, () => false)
    const existing = new Set((await prisma.shop.findMany({ where: { slug: { startsWith: base.slice(0, 30) } }, select: { slug: true } })).map(s => s.slug))
    try {
      const shop = await prisma.shop.create({
        data: {
          vendorId: access.vendorId, name, slug: shopSlug(name, s => existing.has(s)),
          phone: clean(input.phone, 30) || null, pickupAddress: clean(input.pickupAddress, 500) || null, logo: clean(input.logo, 500) || null,
        },
        select: { id: true },
      })
      // The creator is an owner, so the new shop is theirs to see without re-resolving access.
      const full = await prisma.shop.findFirstOrThrow({ where: { id: shop.id }, select: shopSelect })
      return {
        ...full, ordersToday: 0, ordersOpen: 0,
        abilities: { edit: true, connect: true, manage: true, syncLog: true },
      }
    } catch (e) {
      if ((e as { code?: string }).code !== 'P2002') throw e
    }
  }
  return { error: 'Could not create the shop. Try a different name.' }
}

export async function updateShop(access: VendorAccess, shopId: string, input: ShopInput): Promise<VendorShop | { error: string } | null> {
  if (!access.can('shop.edit', shopId)) return null
  const data: Prisma.ShopUpdateManyMutationInput = {}
  if (input.name !== undefined) {
    const name = clean(input.name, 80)
    if (name.length < 2) return { error: 'Give the shop a name' }
    data.name = name
  }
  if (input.phone !== undefined) data.phone = clean(input.phone, 30) || null
  if (input.pickupAddress !== undefined) data.pickupAddress = clean(input.pickupAddress, 500) || null
  if (input.logo !== undefined) data.logo = clean(input.logo, 500) || null
  await prisma.shop.updateMany({ where: { id: shopId, vendorId: access.vendorId }, data })
  return getShop(access, shopId)
}

/** Pause or resume copying a shop's Daraz orders. */
export async function setShopStatus(access: VendorAccess, shopId: string, status: 'ACTIVE' | 'PAUSED'): Promise<VendorShop | null> {
  if (!access.can('shops.manage') || !access.shopIds.includes(shopId)) return null
  await prisma.shop.updateMany({ where: { id: shopId, vendorId: access.vendorId, status: { not: 'ARCHIVED' } }, data: { status } })
  return getShop(access, shopId)
}

/**
 * Remove a shop. One that has copied orders is archived (hidden, syncs stopped, tokens deleted,
 * history kept); one with none is deleted. The platform's own two shops cannot be removed.
 */
export async function removeShop(access: VendorAccess, shopId: string): Promise<{ removed: 'archived' | 'deleted' } | { error: string } | null> {
  if (!access.can('shops.manage') || !access.shopIds.includes(shopId)) return null
  const shop = await prisma.shop.findFirst({ where: { id: shopId, vendorId: access.vendorId }, select: { id: true, slug: true } })
  if (!shop) return null
  if (access.isPlatform && (shop.slug === 'trendwave' || shop.slug === 'balapasa')) {
    return { error: 'This shop runs the website and cannot be removed' }
  }
  const orders = await prisma.marketplaceOrder.count({ where: { shopId } })
  if (orders === 0) {
    await prisma.shop.deleteMany({ where: { id: shopId, vendorId: access.vendorId } })
    return { removed: 'deleted' }
  }
  await prisma.$transaction([
    prisma.shop.updateMany({ where: { id: shopId, vendorId: access.vendorId }, data: { status: 'ARCHIVED' } }),
    prisma.darazConnection.updateMany({ where: { shopId }, data: { status: 'DISCONNECTED', tokensEnc: null, expiresAt: null, refreshExpiresAt: null } }),
  ])
  return { removed: 'archived' }
}

export interface OrderFilters { shopId?: string | null; state?: string | null; q?: string | null; page?: number }

/** Daraz orders of the shops the caller may see, newest first. Read-only. */
export async function listOrders(access: VendorAccess, filters: OrderFilters) {
  const allowed = access.shopsWith('orders.view')
  const shopIds = filters.shopId ? allowed.filter(id => id === filters.shopId) : allowed
  const page = Math.max(1, filters.page || 1)
  if (!shopIds.length) return { orders: [], total: 0, page, totalPages: 1 }

  const q = (filters.q ?? '').trim().slice(0, 60)
  const closed = closedFilter()
  const where: Prisma.MarketplaceOrderWhereInput = {
    shopId: { in: shopIds },
    ...(filters.state === 'open' ? { NOT: closed } : filters.state === 'closed' ? { OR: closed } : {}),
    ...(q ? {
      AND: [{
        OR: [
          { externalId: { contains: q } },
          { customerName: { contains: q, mode: 'insensitive' } },
          { phone: { contains: q } },
          { items: { some: { name: { contains: q, mode: 'insensitive' } } } },
        ],
      }],
    } : {}),
  }
  const [orders, total] = await Promise.all([
    prisma.marketplaceOrder.findMany({ where, orderBy: { placedAt: 'desc' }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, include: { items: true } }),
    prisma.marketplaceOrder.count({ where }),
  ])
  return { orders, total, page, totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)) }
}

export async function getOrder(access: VendorAccess, orderId: string) {
  const shopIds = access.shopsWith('orders.view')
  if (!shopIds.length) return null
  return prisma.marketplaceOrder.findFirst({ where: { id: orderId, shopId: { in: shopIds } }, include: { items: true } })
}

/** Recent order-sync runs for the shops whose log the caller may read. */
export async function listRuns(access: VendorAccess, filters: { shopId?: string | null } = {}) {
  const allowed = access.shopsWith('synclog.view')
  const shopIds = filters.shopId ? allowed.filter(id => id === filters.shopId) : allowed
  if (!shopIds.length) return []
  return prisma.syncRun.findMany({ where: { shopId: { in: shopIds } }, orderBy: { startedAt: 'desc' }, take: 40 })
}

const accountSelect = {
  id: true, name: true, contactName: true, phone: true, email: true, pan: true, status: true, approvedAt: true,
} satisfies Prisma.VendorSelect

/** The vendor's business details. Owners only. */
export async function getAccount(access: VendorAccess) {
  if (!access.can('account.manage')) return null
  return prisma.vendor.findUnique({ where: { id: access.vendorId }, select: accountSelect })
}

/** Contact details only: the business name and PAN are what the admin approved. */
export async function updateAccount(access: VendorAccess, input: { contactName?: unknown; phone?: unknown; email?: unknown }) {
  if (!access.can('account.manage')) return null
  const data: Prisma.VendorUpdateInput = {}
  if (input.contactName !== undefined) {
    const v = clean(input.contactName, 80)
    if (!v) return { error: 'Contact name is required' }
    data.contactName = v
  }
  if (input.phone !== undefined) {
    const v = clean(input.phone, 30)
    if (v.replace(/\D/g, '').length < 7) return { error: 'Enter a valid phone number' }
    data.phone = v
  }
  if (input.email !== undefined) {
    const v = clean(input.email, 120)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { error: 'Enter a valid email address' }
    data.email = v
  }
  return prisma.vendor.update({ where: { id: access.vendorId }, data, select: accountSelect })
}
