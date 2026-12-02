// The rules of printing a vendor's website orders: what a print request may say, what a label and
// a vendor invoice carry, and the pick list's lines. Pure and import-free, so the print service and
// the tests use the same rules.
//
// Unlike Daraz printing (print-rules.ts), nothing here is fetched from anyone: the label and the
// invoice are our own pages. The sender is always the seller's shop and the invoice's seller is
// the vendor, never the platform. No link is printed: a shipment stores none.

export type SiteKind = 'label' | 'invoice' | 'pick-list'
export type SitePaper = 'printer' | '115x160' | 'a4' | 'a4x2'

export const SITE_MAX_PRINT = 200
const KINDS: readonly SiteKind[] = ['label', 'invoice', 'pick-list']
const PAPERS: readonly SitePaper[] = ['printer', '115x160', 'a4', 'a4x2']
/** Our order ids: cuids and the vendor packages' derived ids (`vo_` and hex). */
const ORDER_ID = /^[A-Za-z0-9_-]{8,40}$/

export const SITE_SAY = Object.freeze({
  unreadable: 'This print request could not be read. Go back to the website orders and print from there.',
  nothingTicked: 'Tick at least one order first.',
  tooMany: `Print up to ${SITE_MAX_PRINT} orders at a time.`,
  notFound: 'These orders could not be found. Go back to the website orders and tick them again.',
  notYours: 'Not printed: this order is not one of your shops\' website orders.',
  noTracking: 'No tracking number yet. Enter the courier and tracking number on the order first.',
  cancelled: 'This order is cancelled, so it has no label.',
  returned: 'This order came back, so it has no label.',
  nothingToPick: 'Nothing in this order is waiting to be picked.',
})

export function parseSitePrint(raw: unknown): { kind: SiteKind; paper: SitePaper; orderIds: string[] } | { error: string } {
  if (!raw || typeof raw !== 'object') return { error: SITE_SAY.unreadable }
  const r = raw as Record<string, unknown>
  const kind = typeof r.kind === 'string' && (KINDS as readonly string[]).includes(r.kind) ? r.kind as SiteKind : null
  if (!kind) return { error: SITE_SAY.unreadable }
  const given = r.ids ?? r.orderIds
  const list: unknown[] | null = typeof given === 'string' ? given.split(',') : Array.isArray(given) ? given : null
  if (!list) return { error: SITE_SAY.nothingTicked }
  const seen = new Set<string>()
  for (const entry of list) {
    if (typeof entry !== 'string') return { error: SITE_SAY.notFound }
    const id = entry.trim()
    if (!id) continue
    if (!ORDER_ID.test(id)) return { error: SITE_SAY.notFound }
    seen.add(id)
    if (seen.size > SITE_MAX_PRINT) return { error: SITE_SAY.tooMany }
  }
  if (seen.size === 0) return { error: SITE_SAY.nothingTicked }
  // A paper this page does not know is A4, one label a sheet: the panel's preselected paper.
  const paper = typeof r.paper === 'string' && (PAPERS as readonly string[]).includes(r.paper) ? r.paper as SitePaper : 'a4'
  return { kind, paper, orderIds: [...seen] }
}

export interface SitePrintShop { name: string; pickupAddress: string | null; pickupDistrict: string | null; phone: string | null }
export interface SitePrintItem { name: string; variant: string | null; sku: string | null; picture: string | null; quantity: number; price: number }
export interface SitePrintOrder {
  orderCode: string; stage: string; placedAt: Date; codAmount: number
  subtotal: number; deliveryCharge: number; total: number
  customer: { name: string; phone: string; address: string; city: string }
  shop: SitePrintShop
  /** courierName: the admin's list name, or what the seller typed for "Other". */
  shipment: { courierName: string; trackingId: string } | null
  items: SitePrintItem[]
}

export interface LabelData {
  from: { name: string; address: string; phone: string }
  to: { name: string; phone: string; address: string }
  code: string; cash: number; tracking: string; courier: string
}
export interface InvoiceLine { name: string; variant: string; quantity: number; price: number; amount: number }
export interface InvoiceData {
  seller: { name: string; shop: string; pan: string; address: string; phone: string }
  buyer: { name: string; phone: string; address: string }
  code: string; date: string; lines: InvoiceLine[]; subtotal: number; delivery: number; total: number
}

const join = (...parts: (string | null | undefined)[]) => parts.map(p => (p ?? '').trim()).filter(Boolean).join(', ')

/** The shop's pickup address with its district, unless the address already names it. */
function pickupLine(shop: SitePrintShop): string {
  const address = (shop.pickupAddress ?? '').trim()
  const district = (shop.pickupDistrict ?? '').trim()
  if (district && address.toLowerCase().includes(district.toLowerCase())) return address
  return join(address, district)
}

/** The shop's phone, or the vendor's when the shop has none of its own. Never the platform's. */
const senderPhone = (shop: SitePrintShop, vendorPhone?: string | null) => (shop.phone ?? '').trim() || (vendorPhone ?? '').trim()

export function labelData(order: SitePrintOrder, opts: { vendorPhone?: string | null } = {}): LabelData | { skip: string } {
  if (order.stage === 'CANCELLED') return { skip: SITE_SAY.cancelled }
  if (order.stage === 'RETURNED') return { skip: SITE_SAY.returned }
  if (!order.shipment || !order.shipment.trackingId.trim()) return { skip: SITE_SAY.noTracking }
  return {
    from: { name: order.shop.name, address: pickupLine(order.shop), phone: senderPhone(order.shop, opts.vendorPhone) },
    to: { name: order.customer.name, phone: order.customer.phone, address: join(order.customer.address, order.customer.city) },
    code: order.orderCode,
    cash: order.codAmount,
    tracking: order.shipment.trackingId.trim(),
    courier: order.shipment.courierName,
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000
/** "1 Dec 2026", the day in Nepal. */
export function nepalDate(at: Date): string {
  const d = new Date(at.getTime() + NEPAL_OFFSET_MS)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

export function invoiceData(order: SitePrintOrder, vendor: { name: string; pan: string | null; phone?: string | null }): InvoiceData {
  return {
    seller: {
      name: vendor.name, shop: order.shop.name, pan: (vendor.pan ?? '').trim(),
      address: pickupLine(order.shop), phone: senderPhone(order.shop, vendor.phone),
    },
    buyer: { name: order.customer.name, phone: order.customer.phone, address: join(order.customer.address, order.customer.city) },
    code: order.orderCode,
    date: nepalDate(order.placedAt),
    lines: order.items.map(i => ({ name: i.name, variant: i.variant ?? '', quantity: i.quantity, price: i.price, amount: Math.round(i.price * i.quantity * 100) / 100 })),
    subtotal: order.subtotal, delivery: order.deliveryCharge, total: order.total,
  }
}

/** The shape piece 2's pickListPage takes. */
export interface SitePickLine { key: string; sku: string; name: string; variation: string; image: string | null; quantity: number; orders: string[] }

const norm = (s: string) => s.trim().toLowerCase()
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const OPEN_FOR_PICKING = ['NEW', 'ACCEPTED', 'PACKED']

/** Whether an order still has something to pick: it has not left the shop and has not ended. */
export const pickable = (stage: string) => OPEN_FOR_PICKING.includes(stage)

/** Every item across the orders, added up per shelf position (SKU and variant, or name and variant). */
export function sitePickLines(orders: Pick<SitePrintOrder, 'orderCode' | 'items'>[]): SitePickLine[] {
  const lines = new Map<string, SitePickLine>()
  for (const order of orders) {
    for (const item of order.items) {
      const sku = (item.sku ?? '').trim()
      const variation = (item.variant ?? '').trim()
      const key = JSON.stringify(sku ? ['sku', norm(sku), norm(variation)] : ['name', norm(item.name), norm(variation)])
      let line = lines.get(key)
      if (!line) {
        line = { key, sku, name: item.name.trim(), variation, image: null, quantity: 0, orders: [] }
        lines.set(key, line)
      }
      line.quantity += item.quantity
      if (!line.image && item.picture) line.image = item.picture
      if (!line.orders.includes(order.orderCode)) line.orders.push(order.orderCode)
    }
  }
  return [...lines.values()].sort((a, b) =>
    (Number(!a.sku) - Number(!b.sku)) ||
    compare(norm(a.sku), norm(b.sku)) ||
    (a.sku ? 0 : compare(norm(a.name), norm(b.name))) ||
    compare(norm(a.variation), norm(b.variation)) ||
    compare(a.key, b.key))
}
