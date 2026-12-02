// Printing a vendor's website orders: labels, the vendor's invoices and a pick list. Server only.
//
// Orders are read only through vendor_orders of the shops where the caller holds
// siteorders.fulfil (and of the caller's vendor); a ticked id that is missing or another shop's is
// left out and counted in a notice, never looked up. No Daraz call, no print gate: every page is
// our own. The printed marks are stamped before the page is answered. The customer's email,
// account id and map pin are never selected; their name, phone and address go through contactFor.
import 'server-only'
import bwipjs from 'bwip-js/node'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { VendorAccess } from '@/lib/vendor/access'
import { messagePage, pickListPage, printHeaders, siteLabelPage, vendorInvoicePage, type Notice, type SiteLabel } from '@/lib/vendor/print-html'
import { nepalTime } from '@/lib/vendor/print-rules'
import {
  SITE_SAY, invoiceData, labelData, pickable, sitePickLines,
  type SiteKind, type SitePaper, type SitePrintOrder,
} from '@/lib/vendor/site-print-rules'
import { contactFor } from '@/lib/vendor-orders/lifecycle'
import { getSellingTexts } from '@/lib/vendor-orders/settings'

const NOTHING_TITLE = 'Nothing to print'
const NOTHING_TEXT = 'None of these orders could be printed. The reason for each is below.'
const PROVIDER_NAME: Record<string, string> = { PICKNDROP: 'Pick & Drop', PATHAO: 'Pathao' }

/** A page that is just a sentence, under the print headers. Also used by the print route. */
export function siteMessageResponse(status: number, title: string, text: string, notices: Notice[] = []): Response {
  return new Response(messagePage({ title, text, notices }), { status, headers: printHeaders(crypto.randomUUID()) })
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

async function barcodePng(text: string): Promise<string> {
  try {
    const png = await bwipjs.toBuffer({ bcid: 'code128', text, scale: 3, height: 14, includetext: false })
    return `data:image/png;base64,${Buffer.from(png).toString('base64')}`
  } catch {
    return ''
  }
}

type Loaded = SitePrintOrder & { orderId: string; shopId: string }

/** The caller's orders among the ids, in the order they were ticked, with what a print needs. */
async function loadForPrint(access: VendorAccess, orderIds: string[]): Promise<{ orders: Loaded[]; missing: number }> {
  const shops = access.shopsWith('siteorders.fulfil')
  if (!shops.length) return { orders: [], missing: orderIds.length }
  return loadWhere({ orderId: { in: orderIds }, shopId: { in: shops }, vendorId: access.vendorId }, orderIds)
}

/** The orders matching `where` (always narrowed by the caller), in the order of `orderIds`. */
async function loadWhere(where: Prisma.VendorOrderWhereInput, orderIds: string[]): Promise<{ orders: Loaded[]; missing: number }> {
  const rows = await prisma.vendorOrder.findMany({
    where,
    select: {
      orderId: true, shopId: true, stage: true, closedAt: true, createdAt: true,
      order: {
        select: {
          orderCode: true, name: true, phone: true, address: true, city: true,
          codAmount: true, subtotal: true, deliveryCharge: true, total: true,
          items: { select: { productId: true, variantId: true, variantTitle: true, quantity: true, price: true, name: true, image: true } },
        },
      },
    },
  })
  const ids = rows.map(r => r.orderId)
  const productIds = [...new Set(rows.flatMap(r => r.order.items.map(i => i.productId)))]
  const variantIds = [...new Set(rows.flatMap(r => r.order.items.map(i => i.variantId).filter((v): v is string => !!v)))]
  const [shopRows, shipments, products, variants, texts] = await Promise.all([
    prisma.shop.findMany({ where: { id: { in: [...new Set(rows.map(r => r.shopId))] } }, select: { id: true, name: true, pickupAddress: true, pickupDistrict: true, phone: true } }),
    ids.length ? prisma.shipment.findMany({
      where: { orderId: { in: ids }, cancelledAt: null },
      select: { orderId: true, provider: true, carrierKey: true, carrierName: true, trackingId: true },
      orderBy: { bookedAt: 'desc' },
    }) : [],
    productIds.length ? prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, sku: true } }) : [],
    variantIds.length ? prisma.productVariant.findMany({ where: { id: { in: variantIds } }, select: { id: true, sku: true } }) : [],
    getSellingTexts(),
  ])
  const shopOf = new Map(shopRows.map(s => [s.id, s]))
  const shipmentOf = new Map<string, (typeof shipments)[number]>()
  for (const s of shipments) if (!shipmentOf.has(s.orderId)) shipmentOf.set(s.orderId, s)
  const skuOf = new Map<string, string | null>()
  for (const p of products) skuOf.set(p.id, p.sku)
  for (const v of variants) if (v.sku) skuOf.set(`v:${v.id}`, v.sku)
  const listName = new Map(texts.couriers.map(c => [c.key, c.name]))
  const courierName = (s: (typeof shipments)[number]) =>
    s.provider !== 'MANUAL' ? (PROVIDER_NAME[s.provider] ?? s.provider)
      : s.carrierKey === 'OTHER' ? (s.carrierName ?? '') : (listName.get(s.carrierKey ?? '') ?? s.carrierName ?? '')

  const now = new Date()
  const byId = new Map(rows.map(r => [r.orderId, r]))
  const orders: Loaded[] = []
  for (const id of orderIds) {
    const r = byId.get(id)
    if (!r) continue
    const shop = shopOf.get(r.shopId)
    const contact = contactFor({ name: r.order.name, phone: r.order.phone, address: r.order.address, closedAt: r.closedAt }, now)
    const s = shipmentOf.get(r.orderId)
    orders.push({
      orderId: r.orderId, shopId: r.shopId,
      orderCode: r.order.orderCode ?? r.orderId, stage: r.stage, placedAt: r.createdAt,
      codAmount: r.order.codAmount ?? 0, subtotal: r.order.subtotal, deliveryCharge: r.order.deliveryCharge, total: r.order.total,
      customer: { ...contact, city: r.order.city },
      shop: { name: shop?.name ?? '', pickupAddress: shop?.pickupAddress ?? null, pickupDistrict: shop?.pickupDistrict ?? null, phone: shop?.phone ?? null },
      shipment: s ? { courierName: courierName(s), trackingId: s.trackingId } : null,
      items: r.order.items.map(i => ({
        name: i.name, variant: i.variantTitle, quantity: i.quantity, price: i.price, picture: i.image,
        sku: (i.variantId ? skuOf.get(`v:${i.variantId}`) : undefined) ?? skuOf.get(i.productId) ?? null,
      })),
    })
  }
  return { orders, missing: orderIds.length - orders.length }
}

async function stamp(access: VendorAccess, orderIds: string[], kind: SiteKind, at: Date): Promise<void> {
  if (!orderIds.length) return
  const data = kind === 'label' ? { labelPrintedAt: at } : kind === 'invoice' ? { invoicePrintedAt: at } : { pickListPrintedAt: at }
  await prisma.vendorOrder.updateMany({
    where: { orderId: { in: orderIds }, shopId: { in: access.shopsWith('siteorders.fulfil') }, vendorId: access.vendorId },
    data,
  })
}

export async function sitePrintResponse(access: VendorAccess, request: { kind: SiteKind; paper: SitePaper; orderIds: string[] }): Promise<Response> {
  if (access.isPlatform) return siteMessageResponse(404, 'Orders not found', SITE_SAY.notFound)
  const { orders, missing } = await loadForPrint(access, request.orderIds)
  if (orders.length === 0) return siteMessageResponse(404, 'Orders not found', SITE_SAY.notFound)

  const now = new Date()
  const nonce = crypto.randomUUID()
  const general: Notice[] = missing > 0 ? [{ order: '', text: `${plural(missing, 'ticked order')} left out: not found, or not one of your shops' website orders.` }] : []
  const page = (html: string) => new Response(html, { status: 200, headers: printHeaders(nonce) })

  if (request.kind === 'label') {
    const notices: Notice[] = [...general]
    const ready: { id: string; label: Omit<SiteLabel, 'barcode'> }[] = []
    for (const o of orders) {
      const d = labelData(o)
      if ('skip' in d) notices.push({ order: o.orderCode, text: d.skip })
      else ready.push({ id: o.orderId, label: d })
    }
    if (!ready.length) return siteMessageResponse(409, NOTHING_TITLE, NOTHING_TEXT, notices)
    const labels = await Promise.all(ready.map(async r => ({ ...r.label, barcode: await barcodePng(r.label.tracking) })))
    await stamp(access, ready.map(r => r.id), 'label', now)
    return page(siteLabelPage({ labels, paper: request.paper, nonce, notices }))
  }

  if (request.kind === 'invoice') {
    const vendor = await prisma.vendor.findUnique({ where: { id: access.vendorId }, select: { name: true, pan: true, phone: true } })
    const v = vendor ?? { name: access.vendorName, pan: '', phone: '' }
    const invoices = orders.map(o => invoiceData(o, v))
    await stamp(access, orders.map(o => o.orderId), 'invoice', now)
    return page(vendorInvoicePage({ invoices, nonce, notices: general }))
  }

  const notices: Notice[] = [...general]
  const list = orders.filter(o => {
    if (pickable(o.stage)) return true
    notices.push({ order: o.orderCode, text: SITE_SAY.nothingToPick })
    return false
  })
  if (!list.length) return siteMessageResponse(409, NOTHING_TITLE, NOTHING_TEXT, notices)
  const html = pickListPage({
    nonce,
    vendorName: access.vendorName,
    shopNames: [...new Set(list.map(o => o.shop.name))],
    printedAt: nepalTime(now),
    copyLines: [],
    lines: sitePickLines(list),
    orders: list.map(o => ({
      externalId: o.orderCode, shopName: o.shop.name, customerName: o.customer.name, city: o.customer.city,
      trackingCodes: o.shipment ? [o.shipment.trackingId] : [],
      items: o.items.map(i => ({ name: i.name, variation: i.variant ?? '', quantity: i.quantity })),
    })),
    notices,
  })
  await stamp(access, list.map(o => o.orderId), 'pick-list', now)
  return page(html)
}

/**
 * The customer's copy of a seller's invoice, for the signed-in owner of the order, only once it is
 * delivered (the caller checks both). No printed mark: those are the vendor's.
 */
export async function customerVendorInvoice(orderId: string): Promise<Response | null> {
  const { orders } = await loadWhere({ orderId, stage: 'DELIVERED' }, [orderId])
  const o = orders[0]
  if (!o) return null
  const shop = await prisma.shop.findUnique({ where: { id: o.shopId }, select: { vendor: { select: { name: true, pan: true, phone: true } } } })
  if (!shop?.vendor) return null
  const nonce = crypto.randomUUID()
  return new Response(vendorInvoicePage({ invoices: [invoiceData(o, shop.vendor)], nonce }), { status: 200, headers: printHeaders(nonce) })
}
