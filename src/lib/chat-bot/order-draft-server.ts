// Chat ordering, the server side: the bot's three draft tools and the confirm step.
//
// The model only fills Conversation.draftOrder. Prices, stock, the delivery charge and the total all
// come from the same code the website checkout uses: this file calls the checkout's own two route
// handlers (POST /api/shipping/quote, POST /api/orders) in-process, with the requests the checkout
// page would send. Nothing here creates an order row itself, so a chat order passes every check a
// website order passes (site mode, stock, blocked products, sale caps, the signed quote).
import { NextRequest } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getShopScope, listWhere } from '@/lib/catalog/scope'
import { priceOrderLines } from '@/lib/order-pricing'
import { planSplit } from '@/lib/vendor-orders/split'
import { computeAutoDiscounts, computeBogoDiscount } from '@/lib/discounts'
import { getRules as getDiscountRules } from '@/app/api/discount-rules/route'
import { normaliseNepalMobile } from '@/lib/delivery/phone'
import { POST as quotePost } from '@/app/api/shipping/quote/route'
import { POST as ordersPost } from '@/app/api/orders/route'
import type { MessageMeta } from '@/lib/app-chat'
import { WEBSITE_VISITOR_NAME } from './admin-view'
import { phoneDigits } from './tool-rules'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'
import type { BotSettings } from './settings'
import {
  parseDraft, newCode, canConfirm, totalMoved, pickOption, summaryText, refusalText, nepalDayStart, placedText, againText, asLang, justPlaced,
  MAX_LINES, MAX_QTY, CHAT_ORDER_NOTE, type Draft, type DraftLine, type SummaryView, type OrderLimits,
} from './order-draft'

const INTERNAL = 'http://chat-order.internal'
const MAX_AREAS = 8

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const field = (input: unknown, key: string): unknown => (input && typeof input === 'object' ? (input as Record<string, unknown>)[key] : undefined)

// ── The draft row ────────────────────────────────────────────────────────────

async function loadDraft(conversationId: string): Promise<Draft> {
  const row = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { draftOrder: true } })
  return parseDraft(row?.draftOrder)
}

/**
 * Stores the draft unless a CONFIRM holds it: while an order is being placed from it (a claim under
 * 15 minutes old with no order yet) the tools must not change what is being ordered. False when held,
 * or when the stored draft is no longer the one `read`.
 */
async function saveDraft(conversationId: string, d: Draft, read: Draft): Promise<boolean> {
  const json = JSON.stringify(d)
  // Only over the draft that was read: a CONFIRM that placed the order meanwhile (or a newer summary)
  // must not be overwritten by work that started from the older draft.
  const readPlaced = read.placedOrderId ?? ''
  const readCode = read.shown?.code ?? ''
  const n = await prisma.$executeRaw`
    UPDATE conversations SET draft_order = ${json}::jsonb
    WHERE id = ${conversationId}
      AND coalesce(draft_order->>'placedOrderId', '') = ${readPlaced}
      AND coalesce(draft_order->'shown'->>'code', '') = ${readCode}
      AND (draft_order IS NULL
        OR draft_order->>'claimedAt' IS NULL
        OR draft_order->>'placedOrderId' IS NOT NULL
        OR (draft_order->>'claimedAt')::timestamptz < now() - interval '15 minutes')`
  return n > 0
}

const HELD = { error: 'The order in this chat changed or is being placed right now, so nothing was saved. Tell the customer to wait a moment; if they still want to order, start again with set_order_items.' }

// ── set_order_items ──────────────────────────────────────────────────────────

/** Replaces the draft's lines with products the shop sells itself, in stock, at most 5 lines of 5. */
export async function setItems(conversationId: string, input: unknown): Promise<object> {
  const raw = field(input, 'items')
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'Give at least one item.' }
  if (raw.length > MAX_LINES) return { error: `At most ${MAX_LINES} different products in one chat order. For more, the customer orders on the website.` }

  const scope = await getShopScope()
  const lines: DraftLine[] = []
  for (const it of raw) {
    const slug = str(field(it, 'slug'), 300)
    const wanted = str(field(it, 'variant'), 200)
    const quantity = Number(field(it, 'quantity'))
    if (!slug) return { error: 'Every item needs the product slug from search_products or get_product.' }
    if (!Number.isInteger(quantity) || quantity < 1) return { error: `Quantity for ${slug} must be a whole number, 1 or more.` }
    if (quantity > MAX_QTY) return { error: `At most ${MAX_QTY} of one product in a chat order. For more, the customer orders on the website or asks for a person.` }

    const p = await prisma.product.findFirst({
      where: { slug, isActive: true, AND: listWhere(scope) },
      select: {
        id: true, slug: true, name: true, shopId: true, stock: true, trackInventory: true,
        variants: { where: { isActive: true }, select: { id: true, title: true, stock: true }, orderBy: { createdAt: 'asc' }, take: 60 },
      },
    })
    if (!p) return { error: `No product with the slug ${slug}. Look it up with search_products first.` }
    if (p.shopId !== null && !scope.platformShopIds.includes(p.shopId)) {
      return { error: `${p.name} is sold by another seller and cannot be ordered in chat. Give the customer its product link to order on the website.` }
    }
    let variantId: string | null = null
    let name = p.name
    let stock = p.stock
    if (p.variants.length > 0) {
      const v = p.variants.find(x => x.title.trim().toLowerCase() === wanted.toLowerCase())
      if (!v) {
        return {
          error: wanted ? `${p.name} has no variant called "${wanted}".` : `${p.name} comes in several variants. Ask the customer which one.`,
          variants: p.variants.map(x => x.title),
        }
      }
      variantId = v.id
      name = `${p.name} (${v.title})`
      stock = v.stock
    }
    if (p.trackInventory && stock < quantity) {
      return { error: stock < 1 ? `${name} is out of stock.` : `There is not enough of ${name} in stock for ${quantity}. Offer a smaller quantity.` }
    }
    const same = lines.find(l => l.productId === p.id && l.variantId === variantId)
    if (same) {
      if (same.quantity + quantity > MAX_QTY) return { error: `At most ${MAX_QTY} of one product in a chat order.` }
      same.quantity += quantity
    } else {
      lines.push({ productId: p.id, variantId, slug: p.slug, name, quantity })
    }
  }

  const d = await loadDraft(conversationId)
  if (justPlaced(d, new Date())) return { error: 'An order from this chat was placed a moment ago, so nothing was changed. Tell the customer their order is placed. If they clearly want another order as well, ask them to say so again in two minutes.' }
  // New lines start a new order: the last summary, its claim and any earlier placed order are over.
  const next: Draft = { ...d, lines, shown: null, claimedAt: null, placedOrderId: null }
  if (!(await saveDraft(conversationId, next, d))) return HELD
  return {
    ok: true,
    items: lines.map(l => ({ name: l.name, quantity: l.quantity })),
    next: 'Call set_delivery (pass null for what you were not told), then show_order_summary.',
  }
}

// ── set_delivery ─────────────────────────────────────────────────────────────

function missingOf(d: Draft): string[] {
  const missing: string[] = []
  if (d.lines.length === 0) missing.push('items (call set_order_items)')
  if (!d.name) missing.push('name')
  if (!d.phone) missing.push('mobile number')
  if (d.address.length < 6) missing.push('delivery address with area and city')
  return missing
}

/**
 * Sets who the order is delivered to. Each field is optional: what is not given keeps the draft's
 * value, or the details the customer already gave this chat. Writes the draft only: the thread's own
 * phone (which decides whose orders the bot may show) is never changed here.
 */
export async function setDelivery(conversationId: string, input: unknown, provenPhone: string | null): Promise<object> {
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { customerName: true, customerPhone: true, customerAddress: true, draftOrder: true },
  })
  if (!conv) return { error: 'This chat was not found.' }
  const d = parseDraft(conv.draftOrder)

  const givenPhone = str(field(input, 'phone'), 30)
  let phone = d.phone
  if (givenPhone) {
    const n = normaliseNepalMobile(givenPhone)
    if (!n) return { error: 'That is not a Nepal mobile number. Ask for a 10-digit number starting 98 or 97.' }
    phone = n
  }
  if (!phone) phone = normaliseNepalMobile(conv.customerPhone ?? '') ?? normaliseNepalMobile(provenPhone ?? '') ?? ''

  const known = conv.customerName && conv.customerName !== WEBSITE_VISITOR_NAME ? conv.customerName : ''
  const name = str(field(input, 'name'), 120) || d.name || str(known, 120)
  const givenAddress = str(field(input, 'address'), 300)
  const address = givenAddress || d.address || str(conv.customerAddress, 300)
  const area = str(field(input, 'area'), 200)
  // A new address is a new place: an area picked for the old one no longer applies.
  const pick = area || (givenAddress && givenAddress !== d.address ? null : d.pick)

  const next: Draft = { ...d, name, phone, address, pick, shown: null, claimedAt: d.placedOrderId ? d.claimedAt : null }
  if (!(await saveDraft(conversationId, next, d))) return HELD
  const missing = missingOf(next)
  return missing.length
    ? { ok: true, missing, next: 'Ask the customer for what is missing, then call set_delivery again.' }
    : { ok: true, deliverTo: { name, phone, address }, next: 'Call show_order_summary.' }
}

// ── The summary ──────────────────────────────────────────────────────────────

type OrderItem = { id: string; variantId: string | null; quantity: number }
type Summary =
  | { ok: true; view: Omit<SummaryView, 'code' | 'lang'>; token: string; items: OrderItem[] }
  | { ok: false; result: { error: string; [k: string]: unknown } }

const refuse = (error: string, extra: Record<string, unknown> = {}): Summary => ({ ok: false, result: { error, ...extra } })

/**
 * Prices the draft now: the lines from the database, the delivery charge from the checkout's own
 * quote (the cheapest option that is not Express or store pickup), the automatic discounts the order
 * route applies. The token is the signed quote the order must be placed with.
 */
async function buildSummary(d: Draft): Promise<Summary> {
  const missing = missingOf(d)
  if (missing.length) return refuse('Something is missing before a summary can be shown.', { missing })

  const items: OrderItem[] = d.lines.map(l => ({ id: l.productId, variantId: l.variantId, quantity: l.quantity }))
  const scope = await getShopScope()
  const priced = await priceOrderLines(items, new Date(), scope)
  if (!priced.ok) return refuse(priced.error)
  const split = planSplit(priced.lines, scope.platformShopIds, {})
  if (split.vendor.length > 0 || !split.house) return refuse('One of these products is sold by another seller and cannot be ordered in chat.')
  const subtotal = split.house.subtotal

  const res = await quotePost(new Request(`${INTERNAL}/api/shipping/quote`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      phone: d.phone, name: d.name, address: d.address,
      items: d.lines.map(l => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity })),
      ...(d.pick ? { pick: d.pick } : {}),
    }),
  }))
  const quote = await res.json().catch(() => null) as null | {
    error?: string
    city?: { label?: string; source?: string } | null
    needsArea?: { id: string; label: string }[]
    unresolved?: boolean
    options?: { id: string; provider: string; providerLabel: string; finalCharge: number; token: string }[]
  }
  if (!res.ok || !quote) return refuse(quote?.error || 'The delivery charge could not be checked right now.')
  const areas = Array.isArray(quote.needsArea) ? quote.needsArea : []
  if (areas.length > 0 && quote.city?.source !== 'pick') {
    return refuse('The address matches more than one area. Ask the customer which one, then call set_delivery with its id as area.', {
      areas: areas.slice(0, MAX_AREAS).map(a => ({ id: a.id, label: a.label })),
    })
  }
  if (quote.unresolved) return refuse('The address could not be placed. Ask for the area and city (for example "Kalanki, Kathmandu"), then call set_delivery again.')
  const option = pickOption(Array.isArray(quote.options) ? quote.options : [])
  if (!option) return refuse('No delivery partner covers that address. Offer to hand over to a person.')

  // The same sum as the order route: no coupon, gift card or store credit in chat.
  const rules = await getDiscountRules()
  const discount = Math.min(
    subtotal,
    computeAutoDiscounts(rules, subtotal).orderDiscount
      + computeBogoDiscount(rules, split.house.lines.map(l => ({ id: l.id, price: l.price, quantity: l.quantity }))),
  )
  const total = Math.max(0, subtotal + option.finalCharge - discount)
  return {
    ok: true,
    token: option.token,
    items,
    view: {
      lines: split.house.lines.map(l => ({ name: l.name, quantity: l.quantity, lineTotal: l.price * l.quantity })),
      subtotal, delivery: option.finalCharge, deliveryLabel: option.providerLabel, discount, total,
      name: d.name, phone: d.phone, address: quote.city?.label && !d.address.toLowerCase().includes(quote.city.label.toLowerCase())
        ? `${d.address} (${quote.city.label})` : d.address,
    },
  }
}

/** Stores a fresh summary on the draft and returns it with its text. Null when a CONFIRM holds the draft. */
async function storeSummary(conversationId: string, d: Draft, s: Extract<Summary, { ok: true }>, now: Date): Promise<{ view: SummaryView; text: string } | null> {
  const view: SummaryView = { ...s.view, code: newCode(), lang: d.lang }
  const next: Draft = {
    ...d, claimedAt: null, placedOrderId: null,
    shown: { code: view.code, total: view.total, subtotal: view.subtotal, delivery: view.delivery, discount: view.discount, deliveryLabel: view.deliveryLabel, at: now.toISOString() },
  }
  if (!(await saveDraft(conversationId, next, d))) return null
  return { view, text: summaryText(view) }
}

/** show_order_summary: the result carries the server-written text the loop puts under the bot's reply. */
export async function showSummary(conversationId: string, input: unknown, limits: OrderLimits): Promise<object> {
  const read = await loadDraft(conversationId)
  const d: Draft = { ...read, lang: asLang(field(input, 'language')) }
  const s = await buildSummary(d)
  if (!s.ok) return s.result
  if (s.view.total > limits.maxTotal) {
    return { error: `Orders in chat can be up to Rs ${limits.maxTotal}. This one is Rs ${Math.round(s.view.total)}: the customer orders it on the website, or you hand over.` }
  }
  const stored = await storeSummary(conversationId, d, s, new Date())
  if (!stored) return HELD
  return {
    ok: true,
    code: stored.view.code,
    summaryText: stored.text,
    note: 'The shop system puts this summary under your reply, and it already ends by asking whether to place the order. Write only a short friendly line to go above it, in the same language (for example "Hajur, tapaiko order yasto xa:" or "Here is your order:"). Do not ask again, do not repeat the items or amounts, never mention a code, and do not say the order is placed. If you are showing it again because their yes was not clear, say they can just reply yes (or hunxa) to order.',
  }
}

// ── CONFIRM ──────────────────────────────────────────────────────────────────

export interface Confirmed { text: string; meta: MessageMeta | null; alert?: string }

const say = (text: string): Confirmed => ({ text, meta: null })
const STALE_CLAIM_MS = 2 * 60_000
const UNSURE = 'We could not finish placing your order just now. A person from Bala Pasa will check it and reply here. Please do not confirm again.'

async function claim(conversationId: string, code: string, now: Date): Promise<boolean> {
  const at = JSON.stringify(now.toISOString())
  const n = await prisma.$executeRaw`
    UPDATE conversations SET draft_order = jsonb_set(draft_order, '{claimedAt}', ${at}::jsonb)
    WHERE id = ${conversationId}
      AND draft_order->'shown'->>'code' = ${code}
      AND draft_order->>'claimedAt' IS NULL
      AND draft_order->>'placedOrderId' IS NULL`
  return n > 0
}

/** Writes the draft while we hold its claim (saveDraft would refuse: the claim is ours). */
async function writeClaimed(conversationId: string, d: Draft): Promise<void> {
  await prisma.conversation.update({ where: { id: conversationId }, data: { draftOrder: d as unknown as object } })
}

/** Chat orders placed today (Nepal day) for these phones, cancelled ones too: the per-day limit. */
async function ordersToday(phones: (string | null)[], now: Date): Promise<number> {
  const digits = [...new Set(phones.map(p => phoneDigits(p)).filter((p): p is string => !!p))]
  if (digits.length === 0) return 0
  return prisma.order.count({
    where: {
      ...HOUSE_ORDER,
      createdAt: { gte: nepalDayStart(now) },
      deliveryNote: { startsWith: CHAT_ORDER_NOTE },
      OR: digits.flatMap(d => [{ phone: { contains: d } }, { buyerPhone: { contains: d } }]),
    },
  })
}

/**
 * Did an order status message or an invoice go to this WhatsApp customer after the summary? Those are not stored in
 * the thread, so an "ok" to one would otherwise look like the answer to the summary.
 */
export async function toldSince(tx: Prisma.TransactionClient, conv: { platform: string; customerPhone: string | null }, draftPhone: string, since: Date): Promise<boolean> {
  if (conv.platform !== 'WHATSAPP') return false
  const digits = [...new Set([conv.customerPhone, draftPhone].map((p) => phoneDigits(p)).filter((p): p is string => !!p))]
  if (digits.length === 0) return false
  return (await tx.order.count({
    where: {
      ...HOUSE_ORDER,
      AND: [{ OR: [{ waToldAt: { gt: since } }, { waInvoiceAt: { gt: since } }] }],
      OR: digits.flatMap((d) => [{ phone: { contains: d } }, { buyerPhone: { contains: d } }]),
    },
  })) > 0
}

/**
 * The customer agreed to the summary with this code (a plain yes, or CONFIRM <code>). Places the draft's order, once, at the total they were shown.
 *
 * One conditional update claims the draft, so two CONFIRMs (a double tap, a WhatsApp redelivery)
 * place one order. The order is priced again; a total that moved is refused with a new summary. The
 * order itself is created by the website's own order route. A clear refusal from it releases the
 * claim; an unclear failure (a crash, a timeout) keeps it, so the customer cannot place a second
 * order while nobody knows whether the first exists, and staff are told (`alert`).
 */
export async function confirmDraft(
  conversationId: string, code: string, s: Pick<BotSettings, 'orderMaxTotal' | 'orderMaxPerDay'>, siteUrl: string,
  deps: { now?: () => Date } = {},
): Promise<Confirmed> {
  const now = (deps.now ?? (() => new Date()))()
  const limits: OrderLimits = { maxTotal: s.orderMaxTotal, maxPerDay: s.orderMaxPerDay }
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { platform: true, customerPhone: true, customerName: true, draftOrder: true },
  })
  if (!conv) return say(refusalText('none', limits))
  const d = parseDraft(conv.draftOrder)
  const own = normaliseNepalMobile(conv.customerPhone ?? '')
  const buyer = own && own !== d.phone ? own : null
  const buyerName = conv.customerName && conv.customerName !== WEBSITE_VISITOR_NAME ? conv.customerName.slice(0, 120) : ''

  const check = canConfirm(d, code, now, limits, await ordersToday([d.phone, conv.customerPhone], now))
  if (!check.ok) {
    if (check.why === 'expired') {
      // The same order, priced again: nothing was agreed at the old figures any more.
      const fresh = await buildSummary(d)
      const stored = fresh.ok ? await storeSummary(conversationId, d, fresh, now) : null
      if (stored) return { text: `${againText(d.lang, 'old')}\n\n${stored.text}`, meta: { orderSummary: { code: stored.view.code } } }
    }
    // A claim this old with no order means the confirm that took it never finished (a restart):
    // nobody knows whether an order exists, so a person checks instead of the customer waiting.
    if (check.why === 'claimed' && now.getTime() - new Date(d.claimedAt ?? '').getTime() > STALE_CLAIM_MS) {
      return { text: UNSURE, meta: null, alert: 'A chat order was confirmed but never finished. Please check Orders and reply to the customer.' }
    }
    return say(refusalText(check.why, limits, d.lang))
  }
  if (!(await claim(conversationId, code, now))) return say(refusalText('claimed', limits, d.lang))

  let placed = false
  try {
    const fresh = await buildSummary(d)
    if (!fresh.ok) {
      await writeClaimed(conversationId, { ...d, shown: null, claimedAt: null })
      return say(`This order cannot be placed now: ${fresh.result.error}`)
    }
    if (totalMoved(d.shown!.total, fresh.view.total)) {
      const view: SummaryView = { ...fresh.view, code: newCode(), lang: d.lang }
      await writeClaimed(conversationId, {
        ...d, claimedAt: null,
        shown: { code: view.code, total: view.total, subtotal: view.subtotal, delivery: view.delivery, discount: view.discount, deliveryLabel: view.deliveryLabel, at: now.toISOString() },
      })
      return { text: `${againText(d.lang, 'price')}\n\n${summaryText(view)}`, meta: { orderSummary: { code: view.code } } }
    }

    const res = await ordersPost(new NextRequest(`${INTERNAL}/api/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: fresh.items,
        subtotal: fresh.view.subtotal,
        quoteToken: fresh.token,
        paymentMethod: 'COD',
        name: d.name, phone: d.phone, address: d.address,
        // Ordered from another number than the one it is delivered to: the chat's own number is the
        // buyer's, so the daily limit counts every order a chat places, whoever receives it.
        ...(buyer ? { buyerPhone: buyer, ...(buyerName ? { buyerName } : {}) } : {}),
        deliveryNote: `${CHAT_ORDER_NOTE} (${conv.platform === 'WHATSAPP' ? 'WhatsApp' : conv.platform === 'APP' ? 'app or website' : 'website'})`,
      }),
    }))
    const body = await res.json().catch(() => null) as null | { orderId?: string; orderCode?: string; error?: string }
    if (res.status === 201 && body?.orderId) {
      placed = true
      await writeClaimed(conversationId, { ...d, lines: [], shown: null, claimedAt: now.toISOString(), placedOrderId: body.orderId })
      const order = await prisma.order.findFirst({ where: { id: body.orderId, ...HOUSE_ORDER }, select: { orderCode: true, total: true } }).catch(() => null)
      const orderCode = order?.orderCode ?? body.orderCode ?? ''
      const total = order?.total ?? d.shown!.total
      const url = `/track-order?code=${encodeURIComponent(orderCode)}`
      return {
        text: placedText(d.lang, { code: orderCode, total, link: `${siteUrl}${url}` }),
        meta: orderCode ? { order: { code: orderCode, url } } : null,
        ...(order && totalMoved(d.shown!.total, order.total)
          ? { alert: `Chat order ${orderCode} was placed at Rs ${order.total}, but the customer was shown Rs ${d.shown!.total}. Please check it.` }
          : {}),
      }
    }
    // 503 is the store closed or orders paused: refused before anything is written.
    if (res.status >= 500 && res.status !== 503) {
      // The route answered an error after it may have written: nobody knows, so the claim stays.
      return { text: UNSURE, meta: null, alert: 'A chat order may or may not have been placed (the order step failed). Please check Orders and reply to the customer.' }
    }
    // A clear refusal (out of stock, store paused, a changed price): nothing was written.
    await writeClaimed(conversationId, { ...d, shown: null, claimedAt: null })
    return say(`This order could not be placed: ${body?.error || 'please try again in a moment.'} Ask me to show your order again when you are ready.`)
  } catch (e) {
    console.error('[chat-order] confirm failed', conversationId, e)
    if (placed) return { text: 'Your order is placed. Thank you! A person from Bala Pasa will send your order code here.', meta: null, alert: 'A chat order was placed but its confirmation could not be written. Please send the customer their order code.' }
    return { text: UNSURE, meta: null, alert: 'A chat order may or may not have been placed (an error during confirm). Please check Orders and reply to the customer.' }
  }
}
