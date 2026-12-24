// Pure WhatsApp rules for the chat bot. Type-only import, so it runs under node --test.
import type { MessageMeta } from '../app-chat.ts'

export const STOP_REPLY = "You won't get automatic messages from Bala Pasa here any more. Send START to turn them back on."
export const START_REPLY = 'Messages from Bala Pasa are on again. How can we help?'
/** START while the bot is off (order updates only): staff, not the assistant, answer the chat. */
export const START_REPLY_STAFF = 'Messages from Bala Pasa are on again. Reply here and our team will help.'

const WA_MAX = 3500

export function isStop(text: string): boolean {
  const t = text.trim().toLowerCase()
  return t === 'stop' || t === 'unsubscribe'
}

export function isStart(text: string): boolean {
  return text.trim().toLowerCase() === 'start'
}

/** Whole rupees (half up) with thousands grouped: `Rs 1,250`, `Rs 123,456`. */
export function rupees(n: number): string {
  return `Rs ${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
}

/** The text, then product cards, then quick replies, as one WhatsApp message of at most 3500 characters. */
export function waReplyText(text: string, meta: MessageMeta | null, siteUrl: string): string {
  const parts: string[] = [text]
  if (meta?.products?.length) {
    parts.push(meta.products.map((p) => `• ${p.name} - ${rupees(p.price)}\n${siteUrl}/products/${p.slug}`).join('\n'))
  }
  if (meta?.quickReplies?.length) parts.push(`Reply with: ${meta.quickReplies.join(' / ')}`)
  const out = parts.join('\n\n')
  if (out.length <= WA_MAX) return out
  const cut = out.slice(0, WA_MAX)
  const nl = cut.lastIndexOf('\n')
  // A line end far back would throw most of the message away: then cut mid-line instead.
  return (nl >= WA_MAX * 0.8 ? cut.slice(0, nl) : cut).trimEnd()
}

/** The phone digits when known, else `lid:<digits of the jid user part>`. */
export function customerKey(phone: string | null, jid: string): string {
  const digits = (phone ?? '').replace(/\D/g, '')
  if (digits) return digits
  return `lid:${jid.split('@')[0].replace(/\D/g, '')}`
}

const STOP_FOOTER = '\nReply STOP to stop these messages.'

export function orderUpdateText(
  o: { code: string; status: string; trackingUrl: string | null; total: number },
  siteUrl: string,
): string | null {
  void siteUrl
  let body: string
  switch (o.status) {
    case 'PENDING':
      body = `Bala Pasa: we received your order ${o.code} (${rupees(o.total)}). We'll message you when it is confirmed.`
      break
    case 'CONFIRMED':
      body = `Bala Pasa: your order ${o.code} is confirmed. We're getting it ready.`
      break
    case 'PROCESSING':
      body = `Bala Pasa: your order ${o.code} is being packed.`
      break
    case 'SHIPPED':
      body = `Bala Pasa: your order ${o.code} is on its way.` + (o.trackingUrl ? ` Track it: ${o.trackingUrl}` : '')
      break
    case 'DELIVERED':
      body = `Bala Pasa: your order ${o.code} was delivered. Thank you for shopping with us.`
      break
    case 'CANCELLED':
      body = `Bala Pasa: your order ${o.code} was cancelled. Reply here if you have a question.`
      break
    default:
      return null
  }
  return body + STOP_FOOTER
}

/**
 * What the status sweep does with an order: send the message, only record the status as told, or leave it.
 * Orders placed before `since` (the switch-on time) and seller orders are never messaged.
 */
export function orderUpdateDue(
  o: { status: string; waToldStatus: string | null; createdAt: Date; shopId: string | null; paymentMethod: string; paymentStatus: string },
  since: Date | null,
): 'send' | 'record' | 'skip' {
  if (o.shopId) return 'skip'
  if (!since) return 'skip'
  if (o.createdAt.getTime() < since.getTime()) return 'skip'
  if (o.status === o.waToldStatus) return 'skip'
  if (o.status === 'PENDING') {
    // Put back to PENDING (Cancel delivery): never say "received" a second time.
    if (o.waToldStatus !== null) return 'record'
    // Online payment not made yet: wait for it.
    if (o.paymentMethod !== 'COD' && o.paymentStatus === 'UNPAID') return 'skip'
  }
  return 'send'
}

/** At most this many orders a status-message run, oldest `updatedAt` first. */
export const ORDER_UPDATE_BATCH = 20

/** An order as the status sweep reads it. */
export type OrderUpdateRow = {
  id: string
  orderCode: string | null
  status: string
  total: number
  trackingUrl: string | null
  waToldStatus: string | null
  createdAt: Date
  shopId: string | null
  paymentMethod: string
  paymentStatus: string
}

/** The code the customer knows the order by: the order code, else the start of the id, as the site shows it. */
export function orderCode(o: { id: string; orderCode: string | null }): string {
  return o.orderCode ?? o.id.slice(0, 8).toUpperCase()
}

/** WhatsApp number (country code and digits) for a 10-digit Nepal mobile, or null. */
export function waNumber(mobile10: string | null): string | null {
  return mobile10 ? `977${mobile10}` : null
}

/** A phone for logs: only its last 3 digits. */
export function lastDigits(phone: string): string {
  return `...${phone.replace(/\D/g, '').slice(-3)}`
}

/**
 * What the sweep does with one order. `record` marks the status as told without sending: a repeat
 * PENDING, an opted-out customer, no valid number, or a status with no message.
 */
export function orderUpdateAction(
  o: OrderUpdateRow,
  since: Date | null,
  ctx: { optedOut: boolean; jid: string | null },
  siteUrl: string,
): { do: 'skip' } | { do: 'record'; why: 'repeat' | 'opted-out' | 'no-number' | 'no-text' } | { do: 'send'; text: string } {
  const due = orderUpdateDue(o, since)
  if (due === 'skip') return { do: 'skip' }
  if (due === 'record') return { do: 'record', why: 'repeat' }
  if (ctx.optedOut) return { do: 'record', why: 'opted-out' }
  if (!ctx.jid) return { do: 'record', why: 'no-number' }
  const text = orderUpdateText({ code: orderCode(o), status: o.status, trackingUrl: o.trackingUrl, total: o.total }, siteUrl)
  if (text === null) return { do: 'record', why: 'no-text' }
  return { do: 'send', text }
}

/** An order is messaged only once its status has been still this long, so a burst of changes gives one message. */
export const ORDER_UPDATE_SETTLE_MS = 60_000

/**
 * After a failed send, the order is left untold unless recorded:
 * - `wait`: the first 429 (hourly cap, maybe only this number's) in a run skips this order and goes on;
 * - `stop`: a second 429, or any other helper failure (down, not running, erroring), ends the run;
 * - `record`: 400, the helper refused the chat id, so a retry would fail the same way.
 */
export function sendFailureAction(status: number, earlier429s: number): 'stop' | 'record' | 'wait' {
  if (status === 429) return earlier429s > 0 ? 'stop' : 'wait'
  if (status === 400) return 'record'
  return 'stop'
}

/**
 * What a customer message from the linked number does: `off` (not stored) when the WhatsApp bot
 * (CHATBOT_WA), order updates and invoices are all off; `bot` when CHATBOT_WA is on; `inbox` when only order updates are on, so
 * STOP and START work and staff see the chat, but the bot never answers.
 */
export function waChatInMode(s: { wa: boolean; orderUpdates: boolean; invoices?: boolean }): 'off' | 'bot' | 'inbox' {
  if (s.wa) return 'bot'
  return s.orderUpdates || s.invoices ? 'inbox' : 'off'
}

/** The words under the PDF invoice. */
export function invoiceCaption(code: string, total: number): string {
  return `Bala Pasa: here is the invoice for your order ${code} (${rupees(total)}).${STOP_FOOTER}`
}

/**
 * After an invoice was not sent. The order was marked before the send:
 * - `keep` the mark (never sent again): a bad chat id (400), or an answer that leaves it unknown
 *   whether WhatsApp got it (500, 504), because a second copy is worse than a missing one;
 * - `retry` next run and go on: the first 429 of a run;
 * - `stop` the run and retry next time: a second 429, or a helper that is down, not linked or too old.
 */
export function invoiceFailure(status: number, earlier429s: number): 'keep' | 'retry' | 'stop' {
  if (status === 400 || status === 500 || status === 504) return 'keep'
  if (status === 429 && earlier429s === 0) return 'retry'
  return 'stop'
}

/** A customer message as the WhatsApp helper forwards it to /api/internal/chat-in. */
export type ChatInBody = { id: string; jid: string; phone: string | null; name: string | null; text: string }

const JID = /^[^@\s]{1,100}@(s\.whatsapp\.net|lid)$/

/**
 * The helper's `{ id, jid, phone, name, text, kind }`, checked, or null. `kind` is not kept (the
 * helper already puts a placeholder text for a photo or voice note). Only a missing id, chat id or
 * text refuses the message; nothing real is dropped over a limit: a name over 60 characters and a
 * text over 4000 are cut, and a phone that is not 8-15 digits is treated as unknown.
 */
export function chatInBody(raw: unknown): ChatInBody | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const b = raw as Record<string, unknown>
  if (typeof b.id !== 'string' || b.id.length < 1 || b.id.length > 128) return null
  if (typeof b.jid !== 'string' || !JID.test(b.jid)) return null
  if (typeof b.text !== 'string') return null
  const text = b.text.trim().slice(0, 4000).trimEnd()
  if (text.length < 1) return null
  const phone = typeof b.phone === 'string' && /^\d{8,15}$/.test(b.phone) ? b.phone : null
  let name: string | null = null
  if (b.name !== undefined && b.name !== null) {
    if (typeof b.name !== 'string') return null
    name = b.name.trim().slice(0, 60).trim() || null
  }
  return { id: b.id, jid: b.jid, phone, name, text }
}

/**
 * What a WhatsApp customer message does besides being stored. STOP turns automatic messages off
 * and START turns them on, each with one confirmation line (none when the chat is already in that
 * state); neither is answered by the bot, and nor is anything else from a chat that has opted out
 * (staff still see it). `botOn` (CHATBOT_WA) picks the START line: with the bot off, staff answer.
 */
export function waIncomingAction(text: string, optedOut: boolean, botOn: boolean): { noBot: boolean; optOut: 'set' | 'clear' | null; reply: string | null } {
  if (isStop(text)) return optedOut ? { noBot: true, optOut: null, reply: null } : { noBot: true, optOut: 'set', reply: STOP_REPLY }
  if (isStart(text)) return optedOut ? { noBot: true, optOut: 'clear', reply: botOn ? START_REPLY : START_REPLY_STAFF } : { noBot: true, optOut: null, reply: null }
  return { noBot: optedOut, optOut: null, reply: null }
}

/**
 * A chat first seen by its privacy id (`@lid`, no phone) is keyed `lid:<digits>`. Once WhatsApp
 * gives the phone for that chat, the thread is renamed to the phone key, so it stays one thread and
 * keeps its opt-out. Null when there is nothing to rename.
 */
export function lidRename(phone: string | null, jid: string): { from: string; to: string } | null {
  if (!phone || !jid.endsWith('@lid')) return null
  return { from: customerKey(null, jid), to: customerKey(phone, jid) }
}
