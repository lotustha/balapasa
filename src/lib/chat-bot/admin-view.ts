// The admin side of the chat bot: inbox labels, the hand-over bar, the settings page's wording and
// the mapping between the settings form and the stored CHATBOT_* keys. Type-only import, so it runs
// under node --test and in the browser.
import type { BotSettings } from './settings.ts'

const BOT_PLATFORMS = ['APP', 'WEB']

/** The name a website guest's conversation is created with. */
export const WEBSITE_VISITOR_NAME = 'Website visitor'

/** The label over a shop bubble; customer bubbles have none. Rows with no sender are the shop's. */
export function senderLabel(direction: string, sender: string | null | undefined): string | null {
  if (direction !== 'OUT') return null
  return sender === 'BOT' ? 'Assistant' : 'Bala Pasa team'
}

/** What goes before the last message in the inbox list. */
export function previewPrefix(direction: string, sender: string | null | undefined): string {
  if (direction !== 'OUT') return ''
  return sender === 'BOT' ? 'Assistant: ' : 'You: '
}

/**
 * "Bot" or "You" for an app or website chat while the bot can answer it (`botOn`: switched on, a key
 * saved, today's limit not reached); null otherwise, since then only staff answer.
 */
export function botChip(platform: string, botState: string | null | undefined, botOn: boolean): 'Bot' | 'You' | null {
  if (!BOT_PLATFORMS.includes(platform) || !botOn) return null
  return botState === 'HUMAN' ? 'You' : 'Bot'
}

export type BotBar =
  | { text: string; action: string; next: 'BOT' | 'HUMAN' }
  | { text: string; action: null; next: null }

/**
 * The bar over an app or website thread: who is answering and the button that switches it. When the
 * bot cannot answer now it says so, with no button. WhatsApp and Messenger have no bar.
 */
export function botBar(platform: string, botState: string | null | undefined, botOn: boolean): BotBar | null {
  if (!BOT_PLATFORMS.includes(platform)) return null
  if (!botOn) return { text: 'The bot is off for this chat. You are answering.', action: null, next: null }
  return botState === 'HUMAN'
    ? { text: 'You are answering', action: 'Give back to bot', next: 'BOT' }
    : { text: 'The bot is answering', action: 'Take over', next: 'HUMAN' }
}

/** The unread badge's text, or null to hide it. */
export function unreadBadge(n: number | null | undefined): string | null {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 1) return null
  return n > 99 ? '99+' : String(Math.floor(n))
}

/** A conversation's title: a website guest by their phone, anyone else by name. */
export function conversationTitle(c: { customerName: string | null; customerPhone: string | null; customerId: string }): string {
  if (c.customerName === WEBSITE_VISITOR_NAME && c.customerPhone) return c.customerPhone
  return c.customerName ?? c.customerId
}

/** A spend in US$, plainly. */
export function spendText(usd: number): string {
  if (!(usd > 0)) return 'US$0.00'
  if (usd < 0.01) return 'under US$0.01'
  return `US$${usd.toFixed(2)}`
}

/** "Today: 37 replies, US$0.03", or null when the bot has done nothing today. */
export function todayLine(today: { replies: number; costUsd: number } | null | undefined): string | null {
  if (!today || (!(today.replies > 0) && !(today.costUsd > 0))) return null
  const n = today.replies > 0 ? today.replies : 0
  return `Today: ${n} ${n === 1 ? 'reply' : 'replies'}, ${spendText(today.costUsd)}`
}

/**
 * The note after a save. The server moves an out-of-range number to the nearest allowed one (and
 * rounds hours); a blank field keeps the saved value. Only a typed number that changed is called out.
 */
export function savedNote(typed: { dailyCapUsd: string; idleHours: string }, saved: BotSettings): string {
  const moved = (t: string, kept: number) => t.trim() !== '' && Number(t) !== kept
  return moved(typed.dailyCapUsd, saved.dailyCapUsd) || moved(typed.idleHours, saved.idleHours)
    ? 'Saved. A number was outside the allowed range, so it was changed to the nearest allowed value.'
    : 'Saved.'
}

export interface ModelOption { id: string; label: string; blurb: string; recommended: boolean; price: string }

const CHOICES = [
  { id: 'claude-haiku-5-5', label: 'Cheapest', blurb: 'Fast and very cheap. Good for most shops.', recommended: true },
  { id: 'claude-sonnet-5-5', label: 'Balanced', blurb: 'Better with tricky questions. Costs more.', recommended: false },
  { id: 'claude-opus-5-5', label: 'Best', blurb: 'The most careful answers. Costs the most.', recommended: false },
]

const dollars = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2))

/** The model choices, each priced from the given table (US$ per million tokens). */
export function modelOptions(priceOf: (model: string) => { input: number; output: number } | null): ModelOption[] {
  return CHOICES.map((c) => {
    const p = priceOf(c.id)
    return { ...c, price: p ? `US$${dollars(p.input)} in, US$${dollars(p.output)} out per million tokens` : '' }
  })
}

// Form field -> stored key. Only these are ever written.
const FIELDS: [keyof BotSettings, string, 'bool' | 'text' | 'num'][] = [
  ['app', 'CHATBOT_APP', 'bool'],
  ['web', 'CHATBOT_WEB', 'bool'],
  ['name', 'CHATBOT_NAME', 'text'],
  ['greeting', 'CHATBOT_GREETING', 'text'],
  ['dailyCapUsd', 'CHATBOT_DAILY_CAP_USD', 'num'],
  ['idleHours', 'CHATBOT_IDLE_HOURS', 'num'],
  ['model', 'CHATBOT_MODEL', 'text'],
  ['wa', 'CHATBOT_WA', 'bool'],
  ['orderUpdates', 'WA_ORDER_UPDATES', 'bool'],
  ['invoices', 'WA_INVOICES', 'bool'],
  ['orders', 'CHATBOT_ORDERS', 'bool'],
  ['orderMaxTotal', 'CHAT_ORDER_MAX_TOTAL', 'num'],
  ['orderMaxPerDay', 'CHAT_ORDER_MAX_PER_DAY', 'num'],
]

/** Settings as the stored strings. */
export function rawFromSettings(s: BotSettings): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [field, key] of FIELDS) out[key] = String(s[field])
  // The switch-on time is never a form field; it is carried along as it was saved.
  out.WA_ORDER_UPDATES_SINCE = s.orderUpdatesSince ? s.orderUpdatesSince.toISOString() : ''
  out.WA_INVOICES_SINCE = s.invoicesSince ? s.invoicesSince.toISOString() : ''
  return out
}

/**
 * A saved form as stored strings: each BotSettings field the body carries with the right type
 * replaces the current value; anything else in the body is ignored. Null when the body is not an object.
 */
export function bodyToRaw(body: unknown, current: BotSettings): Record<string, string> | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const b = body as Record<string, unknown>
  const out = rawFromSettings(current)
  for (const [field, key, kind] of FIELDS) {
    if (!Object.hasOwn(b, field)) continue
    const v = b[field]
    if (kind === 'bool' && typeof v === 'boolean') out[key] = String(v)
    else if (kind === 'text' && typeof v === 'string') out[key] = v
    else if (kind === 'num' && ((typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))))) out[key] = String(v)
  }
  return out
}

/**
 * WA_ORDER_UPDATES_SINCE after a save. Turning order updates on (from off, or for the first time)
 * starts them now, so orders placed before, including while the switch was off, are never messaged.
 * While the switch stays on, and when it is turned off, the saved time is kept.
 */
export function sinceOnSave(prev: Date | null, prevOn: boolean, nextOn: boolean, now: Date): Date | null {
  if (nextOn && !prevOn) return now
  if (nextOn && !prev) return now
  return prev
}

export type WaLink = { state: 'connected' | 'disconnected' | 'unset'; me: string | null }

/** The line on the settings page that says whether the linked WhatsApp number is connected. */
export function waLinkLine(link: WaLink | null | undefined): { ok: boolean; text: string } {
  if (link?.state === 'connected') return { ok: true, text: `Linked number: connected${link.me ? ` (+${link.me})` : ''}` }
  if (link?.state === 'unset') return { ok: false, text: 'Linked number: not set up on this server' }
  return { ok: false, text: 'Linked number: not connected' }
}
