// A vendor's website orders, as the vendor panel reads them. Every query takes the caller's
// VendorAccess first; the WHERE is always `shopId in access.shopsWith('siteorders.fulfil')`, so a
// missing id and another shop's id read alike (null). The customer's name, phone, address, city
// and delivery note come through contactFor (masked 30 days after the order ended); the email, the
// account id and the map pin are never selected. Money (subtotal, delivery charge, total,
// commission, its per-line rates, settlement) is selected only for shops where the caller holds
// money.view: a packer's answer never carries those keys. The platform vendor has no website
// orders here (its house orders are in the admin): every function answers null or empty for it.
import 'server-only'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { VendorAccess } from '@/lib/vendor/access'
import { applyDue } from '@/lib/vendor-orders/actions'
import { getSellingSettings, getSellingTexts } from '@/lib/vendor-orders/settings'
import { contactFor, transition, type Action, type Actor, type Stage } from '@/lib/vendor-orders/lifecycle'
import { REASON_TEXT } from '@/lib/vendor-orders/lifecycle'

export type SiteTab = 'new' | 'pack' | 'ready' | 'courier' | 'closed'
export const SITE_TABS: SiteTab[] = ['new', 'pack', 'ready', 'courier', 'closed']
const TAB_STAGES: Record<SiteTab, Stage[]> = {
  new: ['NEW'], pack: ['ACCEPTED'], ready: ['PACKED'], courier: ['HANDED_OVER'], closed: ['DELIVERED', 'RETURNED', 'CANCELLED'],
}
const OPEN: Stage[] = ['NEW', 'ACCEPTED', 'PACKED', 'HANDED_OVER']
const PAGE_SIZE = 25
const DAY_MS = 86_400_000

/** What the seller's people may do; manage = siteorders.manage, fulfil = siteorders.fulfil. */
export const SELLER_ACTIONS: Record<'manage' | 'fulfil', Action[]> = {
  manage: ['accept', 'reject', 'seller-cancel', 'mark-delivered', 'report-returned', 'report-lost'],
  fulfil: ['pack', 'hand-over'],
}

/** The caller's part on one shop's orders, for the state machine. */
export function actorOf(access: VendorAccess, shopId: string): Actor {
  if (access.isOwner) return 'owner'
  return access.can('siteorders.manage', shopId) ? 'manager' : 'packer'
}

export interface SiteOrderItem { productId: string; name: string; variant: string | null; quantity: number; picture: string | null; sku: string | null; price: number }
export interface SiteOrderMoney {
  subtotal: number; deliveryCharge: number; total: number; commissionPaisa: number; settlement: string
  lines: { productId: string; bps: number; basePaisa: number; commissionPaisa: number }[]
}
export interface SiteOrderRow {
  orderId: string; orderCode: string | null; shopId: string; shopName: string; stage: Stage; placedAt: Date
  acceptBy: Date; handOverBy: Date | null; late: boolean; reviewReason: string | null
  /** A first order from this buyer: a forgiven reason then never counts against the shop. */
  buyerNew: boolean
  items: SiteOrderItem[]; codAmount: number
  customer: { name: string; phone: string; address: string; city: string; deliveryNote: string | null }
  shipment: { provider: string; carrierKey: string | null; carrierName: string | null; trackingId: string; bookedAt: Date } | null
  darazStockAt: Date | null
  printed: { label: Date | null; invoice: Date | null; pickList: Date | null }
  allowed: Action[]
  money?: SiteOrderMoney
}
export interface SiteOrder extends SiteOrderRow {
  timeline: { at: Date; source: string; status: string; text: string | null }[]
  cancelledBy: string | null; cancelReason: string | null
  sellerNote: string | null; adminNote: string | null
}

// The state machine reads settlement (a review blocks some actions), so it is selected for everyone
// and returned only inside `money`. The amounts are selected only when the caller may see money.
const orderSelect = {
  orderCode: true, name: true, phone: true, address: true, city: true, deliveryNote: true, codAmount: true,
  items: { select: { productId: true, variantId: true, variantTitle: true, quantity: true, price: true, name: true, image: true } },
} satisfies Prisma.OrderSelect
const rowSelect = {
  orderId: true, shopId: true, stage: true, settlement: true,
  acceptBy: true, handOverBy: true, handedOverAt: true, late: true, reviewReason: true, evidence: true, closedAt: true, createdAt: true,
  darazStockAt: true, labelPrintedAt: true, invoicePrintedAt: true, pickListPrintedAt: true,
  cancelledBy: true, cancelReason: true, cancelNote: true, adminNote: true, buyerNew: true,
  order: { select: orderSelect },
} satisfies Prisma.VendorOrderSelect
const moneyRowSelect = {
  ...rowSelect, commissionPaisa: true, commissionDetail: true,
  order: { select: { ...orderSelect, subtotal: true, deliveryCharge: true, total: true } },
} satisfies Prisma.VendorOrderSelect
type Loaded = Prisma.VendorOrderGetPayload<{ select: typeof rowSelect }> & {
  commissionPaisa?: number; commissionDetail?: Prisma.JsonValue
  order: { subtotal?: number; deliveryCharge?: number; total?: number }
}
/** The select for this caller: with the amounts only when they hold money.view on some shop. */
const selectFor = (access: VendorAccess) => (access.shopsWith('money.view').length ? moneyRowSelect : rowSelect)

type ShipmentRow = { order_id: string; provider: string; carrier_key: string | null; carrier_name: string | null; tracking_id: string; booked_at: Date; evidence: string }

async function liveShipments(orderIds: string[]): Promise<Map<string, ShipmentRow>> {
  if (!orderIds.length) return new Map()
  const rows = await prisma.$queryRaw<ShipmentRow[]>`
    SELECT DISTINCT ON (order_id) order_id, provider, carrier_key, carrier_name, tracking_id, booked_at, evidence
      FROM shipments WHERE order_id = ANY(${orderIds}::text[]) AND cancelled_at IS NULL
     ORDER BY order_id, booked_at DESC`
  return new Map(rows.map(r => [r.order_id, r]))
}

/** SKUs of the ordered products and variants (the variant's own when it has one). */
async function skus(rows: Loaded[]): Promise<Map<string, string | null>> {
  const productIds = [...new Set(rows.flatMap(r => r.order.items.map(i => i.productId)))]
  const variantIds = [...new Set(rows.flatMap(r => r.order.items.map(i => i.variantId).filter((v): v is string => !!v)))]
  const [products, variants] = await Promise.all([
    productIds.length ? prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, sku: true } }) : [],
    variantIds.length ? prisma.productVariant.findMany({ where: { id: { in: variantIds } }, select: { id: true, sku: true } }) : [],
  ])
  const out = new Map<string, string | null>()
  for (const p of products) out.set(p.id, p.sku)
  for (const v of variants) if (v.sku) out.set(`v:${v.id}`, v.sku)
  return out
}

function allowedFor(access: VendorAccess, r: Loaded, shipment: ShipmentRow | undefined): Action[] {
  const actor = actorOf(access, r.shopId)
  const facts = {
    stage: r.stage as Stage, settlement: r.settlement, hasShipment: !!shipment,
    evidence: (shipment?.evidence ?? null) as 'COURIER' | 'MANUAL' | null, late: r.late, reviewReason: r.reviewReason,
  }
  const out: Action[] = []
  const consider = (actions: Action[], ability: 'siteorders.manage' | 'siteorders.fulfil') => {
    if (!access.can(ability, r.shopId)) return
    for (const a of actions) {
      const t = transition(facts, a, actor)
      // A reject or cancel needs its reason, which the form asks for: still allowed.
      if (t.ok || (!t.same && t.error === REASON_TEXT)) out.push(a)
    }
  }
  consider(SELLER_ACTIONS.manage, 'siteorders.manage')
  consider(SELLER_ACTIONS.fulfil, 'siteorders.fulfil')
  return out
}

function toRow(access: VendorAccess, r: Loaded, shopNames: Map<string, string>, shipments: Map<string, ShipmentRow>, skuMap: Map<string, string | null>, now: Date): SiteOrderRow {
  const shipment = shipments.get(r.orderId)
  const contact = contactFor({ name: r.order.name, phone: r.order.phone, address: r.order.address, closedAt: r.closedAt }, now)
  const masked = contact.address !== r.order.address
  const row: SiteOrderRow = {
    orderId: r.orderId, orderCode: r.order.orderCode, shopId: r.shopId, shopName: shopNames.get(r.shopId) ?? '',
    stage: r.stage as Stage, placedAt: r.createdAt, acceptBy: r.acceptBy, handOverBy: r.handOverBy, late: r.late, reviewReason: r.reviewReason, buyerNew: r.buyerNew,
    items: r.order.items.map(i => ({
      productId: i.productId, name: i.name, variant: i.variantTitle, quantity: i.quantity, picture: i.image,
      sku: (i.variantId ? skuMap.get(`v:${i.variantId}`) : undefined) ?? skuMap.get(i.productId) ?? null, price: i.price,
    })),
    codAmount: r.order.codAmount ?? 0,
    customer: { ...contact, city: r.order.city, deliveryNote: masked ? null : r.order.deliveryNote },
    shipment: shipment ? { provider: shipment.provider, carrierKey: shipment.carrier_key, carrierName: shipment.carrier_name, trackingId: shipment.tracking_id, bookedAt: shipment.booked_at } : null,
    darazStockAt: r.darazStockAt,
    printed: { label: r.labelPrintedAt, invoice: r.invoicePrintedAt, pickList: r.pickListPrintedAt },
    allowed: allowedFor(access, r, shipment),
  }
  if (access.can('money.view', r.shopId) && r.commissionPaisa !== undefined && r.order.total !== undefined) {
    const detail = Array.isArray(r.commissionDetail) ? r.commissionDetail as { productId?: unknown; bps?: unknown; basePaisa?: unknown; commissionPaisa?: unknown }[] : []
    row.money = {
      subtotal: r.order.subtotal ?? 0, deliveryCharge: r.order.deliveryCharge ?? 0, total: r.order.total,
      commissionPaisa: r.commissionPaisa, settlement: r.settlement,
      lines: detail.map(d => ({ productId: String(d.productId ?? ''), bps: Number(d.bps ?? 0), basePaisa: Number(d.basePaisa ?? 0), commissionPaisa: Number(d.commissionPaisa ?? 0) })),
    }
  }
  return row
}

async function shopNamesFor(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map()
  const shops = await prisma.shop.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
  return new Map(shops.map(s => [s.id, s.name]))
}

/** Whether the clock may already have moved this order (a deadline passed), so applyDue runs first. */
function maybeDue(r: { stage: string; acceptBy: Date; handOverBy: Date | null; handedOverAt?: Date | null }, now: Date, minCloseDays: number): boolean {
  const t = now.getTime()
  if (r.stage === 'NEW') return r.acceptBy.getTime() <= t
  if (r.stage === 'ACCEPTED' || r.stage === 'PACKED') return !!r.handOverBy && r.handOverBy.getTime() <= t
  if (r.stage === 'HANDED_OVER') return !!r.handedOverAt && t - r.handedOverAt.getTime() >= minCloseDays * DAY_MS
  return false
}

function whereFor(access: VendorAccess, f: { shopId?: string; q?: string }): Prisma.VendorOrderWhereInput | null {
  const shops = access.shopsWith('siteorders.fulfil')
  if (f.shopId && !shops.includes(f.shopId)) return null
  const where: Prisma.VendorOrderWhereInput = { shopId: { in: f.shopId ? [f.shopId] : shops }, vendorId: access.vendorId }
  const q = f.q?.trim().slice(0, 60)
  if (q) {
    where.order = {
      OR: [
        { orderCode: { contains: q, mode: 'insensitive' } },
        { name: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q.replace(/[^\d+]/g, '') || q } },
      ],
    }
  }
  return where
}

export async function listSiteOrders(access: VendorAccess, f: { shopId?: string; tab?: SiteTab; q?: string; page?: number }):
  Promise<{ orders: SiteOrderRow[]; total: number; page: number; totalPages: number; counts: Record<SiteTab, number> }> {
  const empty = { orders: [], total: 0, page: 1, totalPages: 1, counts: { new: 0, pack: 0, ready: 0, courier: 0, closed: 0 } }
  if (access.isPlatform) return empty
  const base = whereFor(access, f)
  if (!base || !access.shopsWith('siteorders.fulfil').length) return empty
  const tab: SiteTab = f.tab && SITE_TABS.includes(f.tab) ? f.tab : 'new'
  const where: Prisma.VendorOrderWhereInput = { ...base, stage: { in: TAB_STAGES[tab] } }
  const now = new Date()

  const read = async (page: number) => {
    const total = await prisma.vendorOrder.count({ where })
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
    const p = Math.min(Math.max(1, Math.floor(page) || 1), totalPages)
    const rows = await prisma.vendorOrder.findMany({
      where, select: selectFor(access),
      orderBy: tab === 'new' ? { acceptBy: 'asc' } : tab === 'closed' ? { closedAt: 'desc' } : { createdAt: 'asc' },
      skip: (p - 1) * PAGE_SIZE, take: PAGE_SIZE,
    })
    return { total, totalPages, p, rows }
  }

  let got = await read(f.page ?? 1)
  // An order whose deadline passed reads as it now is: applied before the vendor can act on it.
  const settings = await getSellingSettings()
  const minDays = Math.min(settings.manualCloseDays, settings.courierSilentDays)
  const due = got.rows.filter(r => OPEN.includes(r.stage as Stage) && maybeDue(r, now, minDays))
  if (due.length) {
    for (const r of due) await applyDue(r.orderId, now).catch(e => console.warn('[site-orders] applyDue failed (non-fatal):', e))
    got = await read(got.p)
  }

  const [grouped, names, shipments, skuMap] = await Promise.all([
    prisma.vendorOrder.groupBy({ by: ['stage'], where: base, _count: true }),
    shopNamesFor([...new Set(got.rows.map(r => r.shopId))]),
    liveShipments(got.rows.map(r => r.orderId)),
    skus(got.rows),
  ])
  const counts: Record<SiteTab, number> = { new: 0, pack: 0, ready: 0, courier: 0, closed: 0 }
  for (const g of grouped) {
    const t = SITE_TABS.find(k => TAB_STAGES[k].includes(g.stage as Stage))
    if (t) counts[t] += g._count
  }
  return {
    orders: got.rows.map(r => toRow(access, r, names, shipments, skuMap, now)),
    total: got.total, page: got.p, totalPages: got.totalPages, counts,
  }
}

export async function getSiteOrder(access: VendorAccess, orderId: string): Promise<SiteOrder | null> {
  if (access.isPlatform) return null
  const shops = access.shopsWith('siteorders.fulfil')
  if (!shops.length || typeof orderId !== 'string' || !orderId) return null
  const where = { orderId, shopId: { in: shops }, vendorId: access.vendorId }
  const first = await prisma.vendorOrder.findFirst({ where, select: { orderId: true } })
  if (!first) return null
  const now = new Date()
  await applyDue(orderId, now).catch(e => console.warn('[site-orders] applyDue failed (non-fatal):', e))
  const r: Loaded | null = await prisma.vendorOrder.findFirst({ where, select: selectFor(access) })
  if (!r) return null
  const [names, shipments, skuMap, logs] = await Promise.all([
    shopNamesFor([r.shopId]),
    liveShipments([r.orderId]),
    skus([r]),
    // any-order: the vendor order found above, scoped to the caller's shops
    prisma.orderStatusLog.findMany({
      where: { orderId }, select: { source: true, rawStatus: true, comment: true, createdAt: true }, orderBy: { createdAt: 'asc' },
    }),
  ])
  return {
    ...toRow(access, r, names, shipments, skuMap, now),
    timeline: logs.map(l => ({ at: l.createdAt, source: l.source, status: l.rawStatus, text: l.comment })),
    cancelledBy: r.cancelledBy, cancelReason: r.cancelReason, sellerNote: r.cancelNote, adminNote: r.adminNote,
  }
}

/** The shop of one of the caller's website orders, or null (missing, or another shop's). */
export async function siteOrderShop(access: VendorAccess, orderId: string): Promise<string | null> {
  if (access.isPlatform) return null
  const shops = access.shopsWith('siteorders.fulfil')
  if (!shops.length) return null
  const row = await prisma.vendorOrder.findFirst({ where: { orderId, shopId: { in: shops }, vendorId: access.vendorId }, select: { shopId: true } })
  return row?.shopId ?? null
}

/**
 * Removes a hand-entered shipment, while the order is accepted or packed (before hand-over). A
 * courier booking is never removed here. The order keeps its stage.
 */
export async function clearShipment(access: VendorAccess, orderId: string): Promise<{ ok: true } | { ok: false; status: 404 | 409; error: string }> {
  if (access.isPlatform) return { ok: false, status: 404, error: 'Order not found' }
  const shops = access.shopsWith('siteorders.fulfil')
  return prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw<{ shop_id: string; stage: string }[]>`
      SELECT shop_id, stage FROM vendor_orders WHERE order_id = ${orderId} AND shop_id = ANY(${shops}::text[]) FOR UPDATE`
    const o = rows[0]
    if (!o) return { ok: false as const, status: 404 as const, error: 'Order not found' }
    if (o.stage !== 'ACCEPTED' && o.stage !== 'PACKED') return { ok: false as const, status: 409 as const, error: 'Tracking can be changed only before the order is handed over.' }
    const live = await tx.shipment.findMany({ where: { orderId, cancelledAt: null }, select: { provider: true } })
    if (live.some(s => s.provider !== 'MANUAL')) return { ok: false as const, status: 409 as const, error: 'This order has a courier booking.' }
    if (!live.length) return { ok: false as const, status: 409 as const, error: 'This order has no tracking number to remove.' }
    await tx.shipment.deleteMany({ where: { orderId, provider: 'MANUAL', cancelledAt: null } })
    await tx.vendorOrder.update({ where: { orderId }, data: { evidence: null } })
    return { ok: true as const }
  }, { timeout: 20_000, maxWait: 10_000 })
}

/**
 * What the Website orders page needs beside the list: the caller's shops (for the picker), the
 * admin's courier list (keys and names only; the tracking pattern is the customer's), and after how
 * many days without courier news an order goes to the platform.
 */
export async function siteOrdersContext(access: VendorAccess): Promise<{ shops: { id: string; name: string }[]; couriers: { key: string; name: string }[]; silentDays: number }> {
  const ids = access.isPlatform ? [] : access.shopsWith('siteorders.fulfil')
  const [shops, texts, settings] = await Promise.all([
    ids.length ? prisma.shop.findMany({ where: { id: { in: ids } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : [],
    getSellingTexts(),
    getSellingSettings(),
  ])
  return { shops, couriers: texts.couriers.map(c => ({ key: c.key, name: c.name })), silentDays: settings.courierSilentDays }
}
