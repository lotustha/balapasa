// In-app chat between a signed-in customer and Bala Pasa. A thread is a Conversation with
// platform 'APP' and customerId = the user's id, so it shows in the admin inbox beside
// WhatsApp and Messenger. IN = from the customer, OUT = from the shop. Pure helpers.

export const CHAT_PLATFORM = 'APP'
export const WEB_PLATFORM = 'WEB'
export const CHAT_MAX_CHARS = 2000

export function chatText(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().slice(0, CHAT_MAX_CHARS) : ''
}

/**
 * Only a photo this site stored (/uploads/....webp|jpg|jpeg|png|gif), never an outside link, a
 * path that climbs out, or another file type: the upload route keeps what it is sent, and an SVG
 * opened from our own domain can run script in front of staff.
 */
export function chatMediaUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  return /^\/uploads\/[A-Za-z0-9._\/-]+\.(webp|jpe?g|png|gif)$/i.test(raw) && !raw.includes('..') && !raw.startsWith('//') ? raw : null
}

/**
 * The sender's own id for a message (the website bubble makes one per message and keeps it across
 * retries): absent is null; 8 to 64 letters, digits, `_` or `-` is the id; anything else 'invalid'.
 */
export function chatClientId(raw: unknown): string | null | 'invalid' {
  if (raw === undefined || raw === null) return null
  return typeof raw === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(raw) ? raw : 'invalid'
}

/** A Prisma unique-index conflict (P2002): two writes of the same client id met. */
export function isUniqueConflict(e: unknown): boolean {
  return !!e && typeof e === 'object' && (e as { code?: unknown }).code === 'P2002'
}

export function chatAfter(raw: string | null): Date | null {
  if (!raw) return null
  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? null : d
}

export interface ChatRow {
  id: string
  direction: string
  content: string
  mediaUrl: string | null
  mediaType: string | null
  createdAt: Date
  [other: string]: unknown
}

export interface ChatMessage {
  id: string
  fromMe: boolean
  text: string
  mediaUrl: string | null
  mediaType: string | null
  createdAt: string
  sender: 'me' | 'bot' | 'staff'
  meta: MessageMeta | null
  /** The sender's own id, only on a message sent with one. */
  clientId?: string
}

export interface MessageMeta {
  products?: { slug: string; name: string; price: number; image: string | null; url: string }[]
  quickReplies?: string[]
  /** Chat ordering: the message is an order summary; the code is what CONFIRM must carry. */
  orderSummary?: { code: string }
  /** Chat ordering: the message says an order was placed; its code and tracking page. */
  order?: { code: string; url: string }
}

/** Cards and quick replies a bot message carries; anything malformed is dropped. */
export function chatMeta(raw: unknown): MessageMeta | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const out: MessageMeta = {}
  if (Array.isArray(r.products)) {
    const products: NonNullable<MessageMeta['products']> = []
    for (const p of r.products) {
      if (!p || typeof p !== 'object') continue
      const o = p as Record<string, unknown>
      if (typeof o.slug !== 'string' || typeof o.name !== 'string' || typeof o.url !== 'string') continue
      if (typeof o.price !== 'number' || !Number.isFinite(o.price)) continue
      products.push({ slug: o.slug, name: o.name, price: o.price, image: typeof o.image === 'string' ? o.image : null, url: o.url })
      if (products.length === 4) break
    }
    if (products.length) out.products = products
  }
  if (Array.isArray(r.quickReplies)) {
    const q = r.quickReplies.filter((x): x is string => typeof x === 'string').slice(0, 3)
    if (q.length) out.quickReplies = q
  }
  const sum = r.orderSummary as Record<string, unknown> | null | undefined
  if (sum && typeof sum === 'object' && typeof sum.code === 'string' && /^\d{4}$/.test(sum.code)) out.orderSummary = { code: sum.code }
  const ord = r.order as Record<string, unknown> | null | undefined
  if (ord && typeof ord === 'object' && typeof ord.code === 'string' && /^[A-Z0-9-]{1,80}$/.test(ord.code)
    && typeof ord.url === 'string' && /^\/track[A-Za-z0-9\/?=&%._-]*$/.test(ord.url)) out.order = { code: ord.code, url: ord.url }
  return out.products || out.quickReplies || out.orderSummary || out.order ? out : null
}

export function chatMessageJson(m: ChatRow): ChatMessage {
  return {
    id: m.id,
    fromMe: m.direction === 'IN',
    text: m.content,
    mediaUrl: m.mediaUrl,
    mediaType: m.mediaType,
    createdAt: m.createdAt.toISOString(),
    sender: m.direction === 'IN' ? 'me' : m.sender === 'BOT' ? 'bot' : 'staff',
    meta: chatMeta(m.meta),
    ...(typeof m.clientId === 'string' ? { clientId: m.clientId } : {}),
  }
}

/** The push a customer gets when the shop replies. */
export function replyPushBody(text: string): string {
  return text ? text.slice(0, 140) : 'Sent you a photo'
}

/** How long after a customer's message the app keeps showing "typing" if no reply has come. */
export const BOT_TYPING_MS = 90_000

/**
 * Whether the bot is writing a reply now: the chat is the bot's, a reply is owed (botPendingAt),
 * and that was recent. A run that failed leaves botPendingAt set for the cron to retry, so an old
 * mark must not keep the dots on forever.
 */
export function botTyping(c: { botState: string; botPendingAt: Date | null }, now: Date): boolean {
  if (c.botState !== 'BOT' || !c.botPendingAt) return false
  const age = now.getTime() - c.botPendingAt.getTime()
  return age >= -5_000 && age < BOT_TYPING_MS
}
