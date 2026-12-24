// The tools the chat bot may call: thin wrappers over the shop's existing code. Order tools take
// no phone, email or user id from the model; who is asking comes from ToolCtx alone (tool-rules.ts).
import { prisma } from '@/lib/prisma'
import { getSetting } from '@/lib/appSettings'
import { getSiteSettings } from '@/lib/site-settings'
import { searchProductIds } from '@/lib/product-search'
import { getShopScope, listWhere } from '@/lib/catalog/scope'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'
import { fetchCarrierStatus } from '@/lib/tracking'
import { ACTIVE_STATES } from '@/lib/tracking-shared'
import { providers, quoteAllWith } from '@/lib/delivery/registry'
import { buildParcel } from '@/lib/delivery/parcel'
import { isKtmValley } from '@/lib/delivery-zone'
import { getEnabledPaymentMethods } from '@/lib/payment-methods-server'
import { getReturnWindowDays } from '@/lib/return-eligibility'
import { DEFAULT_FREE_THRESHOLD } from '@/lib/delivery/rules'
import { orderScope, mayView, recognisedQuote } from './tool-rules'
import { setItems, setDelivery, showSummary } from './order-draft-server'
import { LANGS } from './order-draft'
import type { BotTool, ToolCtx } from './loop'

type StrictTool = BotTool & { strict: true }

const MAX_RESULTS = 6
const MAX_ORDERS = 5
const DESCRIPTION_CHARS = 600
const POLICY_CHARS = 4000

/** Plain text of a stored description (many are Daraz HTML), cut to `max`. */
function plain(html: string, max: number): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim().slice(0, max)
}

/** A model-written string: anything that is not a string is empty, and long ones are cut. */
function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}
function arg(input: unknown, key: string, max: number): string {
  return input && typeof input === 'object' ? str((input as Record<string, unknown>)[key], max) : ''
}

// ── Products ─────────────────────────────────────────────────────────────────

const PRODUCT_SELECT = {
  slug: true, name: true, price: true, salePrice: true, salePriceStartsAt: true, salePriceExpiresAt: true,
  stock: true, trackInventory: true, images: true,
} as const

interface ProductRow {
  slug: string; name: string; price: number; salePrice: number | null
  salePriceStartsAt: Date | null; salePriceExpiresAt: Date | null
  stock: number; trackInventory: boolean; images: string[]
}

/** The price a shopper pays now: the sale price only while its window is open (as the product list shows it). */
function livePrice(p: ProductRow, now: Date): { price: number; salePrice: number | null } {
  const ended = !!p.salePriceExpiresAt && p.salePriceExpiresAt <= now
  const notStarted = !!p.salePriceStartsAt && p.salePriceStartsAt > now
  const live = p.salePrice !== null && !ended && !notStarted && p.salePrice < p.price
  return { price: p.price, salePrice: live ? p.salePrice : null }
}

function productCard(p: ProductRow, now: Date) {
  return {
    slug: p.slug,
    name: p.name,
    ...livePrice(p, now),
    inStock: !p.trackInventory || p.stock > 0,
    url: `/products/${p.slug}`,
    image: p.images[0] ?? null,
  }
}

// The same shopper-visible conditions as the list route's search branch (active, not blocked,
// a shop that is listed and open): search ids scoped to the listable shops, then listWhere.
async function searchProducts(query: string) {
  if (!query) return []
  const scope = await getShopScope()
  const ids = (await searchProductIds(query, { shopIds: scope.listShopIds, noShop: scope.noShop.listable })).slice(0, 30)
  if (ids.length === 0) return []
  const rows: (ProductRow & { id: string })[] = await prisma.product.findMany({
    where: { id: { in: ids }, isActive: true, AND: listWhere(scope) },
    select: { id: true, ...PRODUCT_SELECT },
  })
  const rank = new Map(ids.map((id, i) => [id, i]))
  rows.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
  const now = new Date()
  return rows.slice(0, MAX_RESULTS).map(r => productCard(r, now))
}

async function getProduct(slug: string) {
  if (!slug) return { notFound: true }
  const scope = await getShopScope()
  const row = await prisma.product.findFirst({
    where: { slug, isActive: true, AND: listWhere(scope) },
    select: {
      ...PRODUCT_SELECT, description: true,
      variants: { where: { isActive: true }, select: { title: true, price: true, stock: true }, orderBy: { createdAt: 'asc' }, take: 30 },
    },
  })
  if (!row) return { notFound: true }
  const now = new Date()
  const card = productCard(row, now)
  return {
    ...card,
    description: plain(row.description, DESCRIPTION_CHARS),
    variants: row.variants.map(v => ({
      name: v.title,
      price: v.price ?? (card.salePrice ?? card.price),
      inStock: !row.trackInventory || v.stock > 0,
    })),
  }
}

// ── Delivery ─────────────────────────────────────────────────────────────────

// The estimate route quotes Pick & Drop from the city name alone (no address, no coordinates), for a
// default 1 kg parcel. Pathao needs coordinates a chat cannot give, so only Pick & Drop is asked.
// A name the courier does not know would be priced by its catch-all table row, so only a recognised
// place gets a figure (recognisedQuote); anything else is { unknown: true }. A failing lookup throws.
async function deliveryCharge(city: string) {
  if (!city) return { unknown: true }
  const dest = { text: city, district: city, inValley: isKtmValley(city), cityOnly: true }
  const parcel = buildParcel({ subtotal: 0, codAmount: 0 })
  const list = providers.map(p => (p.key === 'PICKNDROP' ? { ...p, isActive: async () => true } : p))
  const { options, errors } = await quoteAllWith(list, dest, parcel, { only: ['PICKNDROP'] })
  if (options.length === 0 && errors.length > 0) throw new Error(errors[0])
  const best = options.find(o => Number.isFinite(o.charge) && o.charge >= 0 && recognisedQuote({ estimated: o.estimated, zone: o.meta?.zone }))
  if (!best) return { unknown: true }
  const eta = Number(best.meta?.dropoffEta)
  return { city, charge: best.charge, days: eta > 0 ? Math.max(1, Math.ceil(eta / 86400)) : null, approximate: true }
}

// ── Orders ───────────────────────────────────────────────────────────────────

const ORDER_SELECT = {
  id: true, orderCode: true, status: true, total: true, createdAt: true, phone: true, buyerPhone: true, userId: true,
  shippingProvider: true, pathaoHash: true, pathaoOrderId: true, trackingUrl: true, carrierTrackingId: true, shopId: true,
} as const
type OrderRow = {
  id: string; orderCode: string | null; status: string; total: number; createdAt: Date; phone: string; buyerPhone: string | null; userId: string | null
  shippingProvider: string | null; pathaoHash: string | null; pathaoOrderId: string | null
  trackingUrl: string | null; carrierTrackingId: string | null; shopId: string | null
}

/** What the carrier says about a parcel on its way; null once an order is closed or when the carrier cannot be reached. */
async function trackingStatus(o: OrderRow): Promise<string | null> {
  if (!ACTIVE_STATES.has(o.status) || !o.shippingProvider) return null
  try {
    const c = await fetchCarrierStatus(o.id, {
      shippingProvider: o.shippingProvider, pathaoHash: o.pathaoHash, pathaoOrderId: o.pathaoOrderId,
      trackingUrl: o.trackingUrl, internalStatus: o.status,
      shippingProviderTrackingId: o.pathaoOrderId, carrierTrackingId: o.carrierTrackingId, shopId: o.shopId,
    })
    return c.liveStatus
  } catch {
    return null
  }
}

async function orderView(o: OrderRow) {
  return {
    code: o.orderCode ?? null,
    status: o.status,
    total: o.total,
    placedAt: o.createdAt.toISOString(),
    trackingStatus: await trackingStatus(o),
  }
}

async function myOrders(ctx: ToolCtx) {
  const scope = orderScope(ctx)
  if (scope.kind === 'mine') {
    const rows: OrderRow[] = await prisma.order.findMany({
      where: { userId: scope.userId, ...HOUSE_ORDER },
      select: ORDER_SELECT, orderBy: { createdAt: 'desc' }, take: MAX_ORDERS,
    })
    return Promise.all(rows.map(orderView))
  }
  if (scope.kind === 'phone') {
    // Stored phones vary in format: narrow by the digits in the database, then compare them properly.
    const d = scope.phoneDigits
    const rows: OrderRow[] = await prisma.order.findMany({
      where: { ...HOUSE_ORDER, OR: [{ phone: { contains: d } }, { buyerPhone: { contains: d } }] },
      select: ORDER_SELECT, orderBy: { createdAt: 'desc' }, take: MAX_ORDERS * 4,
    })
    return Promise.all(rows.filter(o => mayView(scope, o)).slice(0, MAX_ORDERS).map(orderView))
  }
  return { signedIn: false }
}

async function orderStatus(input: unknown, ctx: ToolCtx) {
  const scope = orderScope(ctx, arg(input, 'code', 40))
  if (scope.kind !== 'code') return { notFound: true }
  // Any order (a seller's too) is found by its exact code, as the tracking page does, and then checked
  // against who is asking. "No such order" and "not yours" give the same answer.
  const order: OrderRow | null = await prisma.order.findFirst({ where: { orderCode: scope.code }, select: ORDER_SELECT })
  if (!order) return { notFound: true }
  if (!mayView(scope, order)) return { notFound: true }
  return orderView(order)
}

// ── Shop info ────────────────────────────────────────────────────────────────

const PAYMENT_NAMES: Record<string, string> = { COD: 'Cash on delivery', ESEWA: 'eSewa', KHALTI: 'Khalti' }

/** What the shop's own settings say, for the prompt and for shop_info: nothing here is typed by hand. */
async function storeData() {
  const [site, methods, returnDays, mode, threshold] = await Promise.all([
    getSiteSettings(),
    getEnabledPaymentMethods(),
    getReturnWindowDays(),
    getSetting('DELIVERY_MODE'),
    getSetting('FREE_DELIVERY_THRESHOLD'),
  ])
  const over = Number(threshold)
  const freeDeliveryOver = mode === 'FREE' ? 0 : Number.isFinite(over) && over > 0 ? over : DEFAULT_FREE_THRESHOLD
  return { site, payment: methods.map(m => PAYMENT_NAMES[m] ?? m), returnDays, freeDeliveryOver }
}

/**
 * The shop facts in the bot's prompt, built from the shop's settings every run: payment methods that are
 * switched on, free delivery, the return window, contact details and hours. Policies come from shop_info.
 */
export async function storeFacts(): Promise<string> {
  const { site, payment, returnDays, freeDeliveryOver } = await storeData()
  const lines = [
    `Payment methods available now: ${payment.join(', ')}. No other payment method is accepted.`,
    freeDeliveryOver === 0 ? 'Delivery is free on every order.' : `Delivery is free on orders of Rs ${freeDeliveryOver} or more; below that the charge depends on the address.`,
    `Change-of-mind return window: ${returnDays} days from delivery. For every return, refund, exchange, warranty or cancellation question, call shop_info and answer from its policies.`,
    site.storePhone ? `Shop phone: ${site.storePhone}.` : '',
    site.storeEmail ? `Shop email: ${site.storeEmail}.` : '',
    site.storeAddress ? `Shop address: ${site.storeAddress}.` : '',
    site.content.contact.hours ? `Opening hours: ${plain(site.content.contact.hours, 200)}.` : '',
  ]
  return lines.filter(Boolean).join('\n')
}

async function shopInfo() {
  const { site, payment, returnDays, freeDeliveryOver } = await storeData()
  const cut = (s: string) => plain(s, POLICY_CHARS)
  return {
    name: site.siteName,
    phone: site.storePhone,
    email: site.storeEmail,
    address: site.storeAddress,
    hours: site.content.contact.hours,
    paymentMethods: payment,
    freeDeliveryOver: freeDeliveryOver === 0 ? 'every order' : freeDeliveryOver,
    returnWindowDays: returnDays,
    returnPolicy: cut(site.content.legal.refund),
    deliveryPolicy: cut(site.content.legal.shipping),
    cancellationPolicy: cut(site.content.legal.cancellation),
  }
}

// ── The tool list ────────────────────────────────────────────────────────────

function schema(properties: Record<string, object>): object {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false }
}
const text = (description: string) => ({ type: 'string', description })
const optional = (description: string) => ({ type: ['string', 'null'], description })

/** Chat ordering: on by its own switch, with the shop's limits. */
export interface OrderTools { maxTotal: number; maxPerDay: number }

/**
 * The three tools that fill an order draft. None of them places an order, and none takes a price:
 * the shop system prices the draft, and only the customer's own yes to the summary orders it.
 */
function orderTools(limits: OrderTools): StrictTool[] {
  return [
    {
      name: 'set_order_items', strict: true,
      description: 'Set what the customer wants to order in this chat, replacing anything set before. Pass every item each time. Only the shop\'s own products, at most 5 different products and 5 of each. It does not place an order.',
      input_schema: schema({
        items: {
          type: 'array', description: 'The items to order.',
          items: schema({
            slug: text('The product slug from search_products or get_product.'),
            variant: optional('The exact variant name from get_product (a size or colour), or null when the product has no variants.'),
            quantity: { type: 'integer', description: 'How many, 1 to 5.' },
          }),
        },
      }),
      run: (input, ctx) => setItems(ctx.conversationId, input),
    },
    {
      name: 'set_delivery', strict: true,
      description: 'Set who the order is delivered to. Pass null for anything the customer has not told you in this chat: the shop system keeps what it already knows and tells you what is still missing. It does not place an order.',
      input_schema: schema({
        name: optional('The name of the person receiving the order, or null.'),
        phone: optional('Their Nepal mobile number, 10 digits starting 98 or 97, or null.'),
        address: optional('The delivery address with area and city, for example "Kalanki, Kathmandu, near Bafal chowk", or null.'),
        area: optional('The id of the area the customer chose, only after show_order_summary listed areas to choose from; otherwise null.'),
      }),
      run: (input, ctx) => setDelivery(ctx.conversationId, input, ctx.phone),
    },
    {
      name: 'show_order_summary', strict: true,
      description: 'Work out the order with prices, delivery charge and total, and show the customer the summary under your reply, ending with the question whether to place it. Call it after set_order_items and set_delivery, and again after any change. The order is placed only when the customer says yes to it; you cannot place it.',
      input_schema: schema({ language: { type: 'string', enum: [...LANGS], description: 'The language and script of the customer\'s newest message.' } }),
      run: (input, ctx) => showSummary(ctx.conversationId, input, limits),
    },
  ]
}

export function botTools(opts: { orders?: OrderTools | null } = {}): BotTool[] {
  const ok = async () => ({ ok: true })
  // Said back after a display-only call: the model has sometimes taken the call itself as its answer.
  const shown = async () => ({ ok: true, note: 'Shown under your reply. The customer has not seen any answer from you yet: your thinking is never shown. Now write your full answer to their question as text.' })
  const tools: StrictTool[] = [
    {
      name: 'search_products', strict: true,
      description: 'Search the shop for products by a few words, such as a product name, brand or type. Returns up to 6 products with price, sale price, stock and link. Use this before recommending anything.',
      input_schema: schema({ query: text('What the customer is looking for, in a few words.') }),
      run: input => searchProducts(arg(input, 'query', 100)),
    },
    {
      name: 'get_product', strict: true,
      description: 'Get the details of one product by its slug: price, sale price, stock, a short description and its variants (sizes, colours) with their own prices and stock.',
      input_schema: schema({ slug: text('The slug of the product, as returned by search_products.') }),
      run: input => getProduct(arg(input, 'slug', 200)),
    },
    {
      name: 'delivery_charge', strict: true,
      description: 'Look up the delivery charge and the usual number of days to deliver to a city. The charge is approximate, for a small parcel: say "around Rs X" and that the exact charge is shown at checkout. If the result is unknown, say you cannot check that place and offer to hand over to a person; never guess a figure.',
      input_schema: schema({ city: text('The city or district to deliver to, for example Kathmandu or Pokhara.') }),
      run: input => deliveryCharge(arg(input, 'city', 60)),
    },
    {
      name: 'my_orders', strict: true,
      description: 'List the last 5 orders of the signed-in customer, or of the WhatsApp number this chat comes from, with status, total, date and delivery progress. If it says not signed in, ask them for an order code and use order_status.',
      input_schema: schema({}),
      run: (_input, ctx) => myOrders(ctx),
    },
    {
      name: 'order_status', strict: true,
      description: 'Check one order by its order code. It only answers for the signed-in customer\'s own orders, or for an order placed with the phone number this chat comes from; otherwise it says not found, which can also mean the code is wrong.',
      input_schema: schema({ code: text('The order code the customer gave, for example BLP-AIRP-0001.') }),
      run: (input, ctx) => orderStatus(input, ctx),
    },
    {
      name: 'shop_info', strict: true,
      description: 'Get the shop name, phone, email, address, opening hours, payment methods, free delivery threshold, return window, and the full return and refund, delivery and cancellation policies. Call it before answering any question about returns, refunds, exchanges, warranty, cancellation, payment or delivery times, and answer only from what it says.',
      input_schema: schema({}),
      run: () => shopInfo(),
    },
    {
      name: 'show_products', strict: true,
      description: 'Show product cards to the customer under your reply. Pass the slugs of up to 4 products you found with search_products or get_product.',
      input_schema: schema({ slugs: { type: 'array', items: { type: 'string' }, description: 'Slugs of the products to show.' } }),
      run: shown,
    },
    {
      name: 'suggest_replies', strict: true,
      description: 'Offer the customer up to 3 short quick-reply buttons, at most 24 characters each; longer ones are discarded, for the likely next thing they would say.',
      input_schema: schema({ options: { type: 'array', items: { type: 'string' }, description: 'Short replies the customer can tap.' } }),
      run: shown,
    },
    {
      name: 'hand_over', strict: true,
      description: 'Pass the conversation to a person from the shop. Use it when the customer asks for a person, is upset, or you cannot help.',
      input_schema: schema({
        reason: text('One short sentence for staff on why a person is needed. The customer never sees it.'),
        message: optional('What to tell the customer first, in their language and script, 1 to 3 short sentences. Use it for a refund request or a damaged, faulty, wrong or not-as-described item, after calling shop_info: what the policy says for their case and what to send. Do not say a person will reply; the shop system adds that. Pass null otherwise.'),
      }),
      run: ok,
    },
  ]
  return opts.orders ? [...tools, ...orderTools(opts.orders)] : tools
}
