// The admin side of the chat bot: inbox labels, the hand-over bar, the settings page's wording and
// the mapping between the settings form and the stored CHATBOT_* keys. Type-only import, so it runs
// under node --test and in the browser.
import type { BotSettings } from './settings.ts'

const BOT_PLATFORMS = ['APP', 'WEB']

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

/** "Bot" or "You" for chats the bot can answer (app and website); null elsewhere. */
export function botChip(platform: string, botState: string | null | undefined): 'Bot' | 'You' | null {
  if (!BOT_PLATFORMS.includes(platform)) return null
  return botState === 'HUMAN' ? 'You' : 'Bot'
}

export interface BotBar { text: string; action: string; next: 'BOT' | 'HUMAN' }

/** The bar over a thread the bot can answer: who is answering and the button that switches it. */
export function botBar(platform: string, botState: string | null | undefined): BotBar | null {
  if (!BOT_PLATFORMS.includes(platform)) return null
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
  if (c.customerName === 'Website visitor' && c.customerPhone) return c.customerPhone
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
  ['facts', 'CHATBOT_FACTS', 'text'],
  ['dailyCapUsd', 'CHATBOT_DAILY_CAP_USD', 'num'],
  ['idleHours', 'CHATBOT_IDLE_HOURS', 'num'],
  ['model', 'CHATBOT_MODEL', 'text'],
]

/** Settings as the stored strings. */
export function rawFromSettings(s: BotSettings): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [field, key] of FIELDS) out[key] = String(s[field])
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
