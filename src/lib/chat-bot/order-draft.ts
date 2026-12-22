// Chat ordering: the rules of an order draft. Pure (no imports), so it runs under node --test.
// The bot's tools only fill a draft. An order is placed by the customer's own "CONFIRM <code>"
// message, for the summary the server showed, and only while every rule here still holds.

export const MAX_LINES = 5
export const MAX_QTY = 5
/** A summary can be confirmed for this long; after that the customer is shown a new one. */
export const SUMMARY_TTL_MS = 15 * 60_000
/** Starts the delivery note of every order placed in chat: staff see it, and the daily limit counts it. */
export const CHAT_ORDER_NOTE = 'Ordered in chat'

export interface DraftLine { productId: string; variantId: string | null; slug: string; name: string; quantity: number }
/** The summary the customer was shown: what a CONFIRM agrees to. */
export interface Shown {
  code: string
  total: number
  subtotal: number
  delivery: number
  discount: number
  deliveryLabel: string
  /** ISO time the summary was made. */
  at: string
}
export interface Draft {
  lines: DraftLine[]
  name: string
  phone: string
  address: string
  /** The area the customer chose when the address matched several. */
  pick: string | null
  shown: Shown | null
  /** Set while (and after) a CONFIRM is being turned into an order: a second CONFIRM finds it set. */
  claimedAt: string | null
  placedOrderId: string | null
}

export function emptyDraft(): Draft {
  return { lines: [], name: '', phone: '', address: '', pick: null, shown: null, claimedAt: null, placedOrderId: null }
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const amount = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

/** The stored draft, whatever is in the column: anything malformed is dropped, never thrown on. */
export function parseDraft(raw: unknown): Draft {
  const d = emptyDraft()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return d
  const r = raw as Record<string, unknown>
  if (Array.isArray(r.lines)) {
    for (const l of r.lines) {
      if (!l || typeof l !== 'object') continue
      const o = l as Record<string, unknown>
      const quantity = Number(o.quantity)
      if (typeof o.productId !== 'string' || !o.productId || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY) continue
      d.lines.push({
        productId: o.productId,
        variantId: typeof o.variantId === 'string' && o.variantId ? o.variantId : null,
        slug: str(o.slug, 300),
        name: str(o.name, 300),
        quantity,
      })
      if (d.lines.length === MAX_LINES) break
    }
  }
  d.name = str(r.name, 120)
  d.phone = str(r.phone, 20)
  d.address = str(r.address, 300)
  d.pick = str(r.pick, 200) || null
  d.claimedAt = str(r.claimedAt, 40) || null
  d.placedOrderId = str(r.placedOrderId, 60) || null
  const s = r.shown
  if (s && typeof s === 'object' && !Array.isArray(s)) {
    const o = s as Record<string, unknown>
    const total = amount(o.total), subtotal = amount(o.subtotal), delivery = amount(o.delivery)
    if (typeof o.code === 'string' && /^\d{4}$/.test(o.code) && total !== null && subtotal !== null && delivery !== null && typeof o.at === 'string') {
      d.shown = { code: o.code, total, subtotal, delivery, discount: amount(o.discount) ?? 0, deliveryLabel: str(o.deliveryLabel, 80), at: o.at }
    }
  }
  return d
}

/** The code of a message that is exactly "CONFIRM 4821" (any case, an optional #); null for anything else. */
export function confirmCode(text: string): string | null {
  const m = /^\s*confirm\s+#?(\d{4})\s*$/i.exec(typeof text === 'string' ? text : '')
  return m ? m[1] : null
}

/** A four-digit code, 1000 to 9999. It ties a CONFIRM to one summary; it is not a secret. */
export function newCode(rand: () => number = Math.random): string {
  return String(1000 + Math.min(8999, Math.floor(rand() * 9000)))
}

export type Refusal = 'none' | 'code' | 'expired' | 'claimed' | 'placed' | 'max_total' | 'max_day'
export interface OrderLimits { maxTotal: number; maxPerDay: number }

/** May this CONFIRM place the draft's order? `ordersToday`: chat orders already placed today for this phone. */
export function canConfirm(
  d: Draft, code: string, now: Date, limits: OrderLimits, ordersToday: number,
): { ok: true } | { ok: false; why: Refusal } {
  if (d.placedOrderId) return { ok: false, why: 'placed' }
  if (!d.shown || d.lines.length === 0) return { ok: false, why: 'none' }
  if (d.shown.code !== code) return { ok: false, why: 'code' }
  if (d.claimedAt) return { ok: false, why: 'claimed' }
  const at = new Date(d.shown.at).getTime()
  if (!Number.isFinite(at) || now.getTime() - at > SUMMARY_TTL_MS || now.getTime() < at - 60_000) return { ok: false, why: 'expired' }
  if (d.shown.total > limits.maxTotal) return { ok: false, why: 'max_total' }
  if (ordersToday >= limits.maxPerDay) return { ok: false, why: 'max_day' }
  return { ok: true }
}

/** Rupee totals: a difference under one rupee is rounding, anything more is a different order. */
export function totalMoved(shownTotal: number, freshTotal: number): boolean {
  return !(Math.abs(shownTotal - freshTotal) < 1)
}

/**
 * The delivery option a chat order uses: the cheapest one that is not same-day Express (a paid
 * upgrade the customer must choose) and not picking it up from the store. Null when there is none.
 */
export function pickOption<T extends { id: string; provider: string; finalCharge: number }>(options: readonly T[]): T | null {
  const usable = options.filter((o) => o.id !== 'pnd-express' && o.provider !== 'STORE_PICKUP' && Number.isFinite(o.finalCharge) && o.finalCharge >= 0)
  if (usable.length === 0) return null
  return usable.reduce((best, o) => (o.finalCharge < best.finalCharge ? o : best))
}

export interface SummaryView {
  lines: { name: string; quantity: number; lineTotal: number }[]
  subtotal: number
  delivery: number
  deliveryLabel: string
  discount: number
  total: number
  name: string
  phone: string
  address: string
  code: string
}

const rs = (n: number): string => `Rs ${Math.round(n).toLocaleString('en-IN')}`
const NAME_CHARS = 60
const short = (name: string): string => (name.length > NAME_CHARS ? name.slice(0, NAME_CHARS).replace(/\s+\S*$/, '') + '...' : name)

/** The summary as the customer reads it, on every channel. Written by the server, never by the model. */
export function summaryText(s: SummaryView): string {
  const out = ['Your order:']
  for (const l of s.lines) out.push(`${l.quantity} x ${short(l.name)}: ${rs(l.lineTotal)}`)
  out.push(`Delivery${s.deliveryLabel ? ` (${s.deliveryLabel})` : ''}: ${s.delivery === 0 ? 'Free' : rs(s.delivery)}`)
  if (s.discount > 0) out.push(`Discount: - ${rs(s.discount)}`)
  out.push(`Total: ${rs(s.total)}`, 'Payment: Cash on delivery', `Deliver to: ${s.name}, ${s.phone}`, s.address, '', `Reply CONFIRM ${s.code} to place this order.`)
  return out.join('\n')
}

/** What the customer is told when a CONFIRM cannot place an order. */
export function refusalText(why: Refusal, limits: OrderLimits): string {
  switch (why) {
    case 'placed': return 'This order is already placed. Tell me if you would like to order something else.'
    case 'claimed': return 'This order is already being placed. Please wait a moment.'
    case 'expired': return 'That summary is more than 15 minutes old. Ask me to show your order again, then confirm it.'
    case 'code': return 'That code does not match your latest order summary. Please use the code in the newest summary.'
    case 'max_total': return `Orders in chat can be up to ${rs(limits.maxTotal)}. Please order this one on the website, or ask for a person.`
    case 'max_day': return `You have reached today's limit of ${limits.maxPerDay} chat orders. Please order on the website, or ask for a person.`
    default: return 'There is no order waiting to be confirmed. Tell me what you would like to order.'
  }
}

/** The instant today began in Nepal (UTC+05:45), for "orders today". */
export function nepalDayStart(now: Date): Date {
  const OFFSET = (5 * 60 + 45) * 60_000
  const local = now.getTime() + OFFSET
  return new Date(local - (local % 86_400_000) - OFFSET)
}
