// Bot settings, parsed from raw key/value strings. Import-free so it runs under node --test.

export interface BotSettings {
  app: boolean
  web: boolean
  name: string
  greeting: string
  /** Shop facts for the prompt: built from the shop's settings at run time (tools.ts storeFacts), never stored. */
  facts: string
  dailyCapUsd: number
  idleHours: number
  model: string
  wa: boolean
  orderUpdates: boolean
  orderUpdatesSince: Date | null
  /** The PDF invoice goes to the customer on WhatsApp once their order is confirmed. */
  invoices: boolean
  /** When that was switched on: older orders get none. */
  invoicesSince: Date | null
  /** Chat ordering: the bot may fill an order draft and a CONFIRM places a cash-on-delivery order. */
  orders: boolean
  /** The largest total (rupees) an order placed in chat may have. */
  orderMaxTotal: number
  /** Chat orders one phone may place in a Nepal day. */
  orderMaxPerDay: number
}

export const BOT_KEYS: readonly string[] = [
  'CHATBOT_APP',
  'CHATBOT_WEB',
  'CHATBOT_NAME',
  'CHATBOT_GREETING',
  'CHATBOT_DAILY_CAP_USD',
  'CHATBOT_IDLE_HOURS',
  'CHATBOT_MODEL',
  'CHATBOT_WA',
  'WA_ORDER_UPDATES',
  'WA_ORDER_UPDATES_SINCE',
  'WA_INVOICES',
  'WA_INVOICES_SINCE',
  'CHATBOT_ORDERS',
  'CHAT_ORDER_MAX_TOTAL',
  'CHAT_ORDER_MAX_PER_DAY',
]

export const BOT_MODELS: readonly string[] = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
const DEFAULT_MODEL = 'claude-haiku-5-5'

function on(v: string | null | undefined): boolean {
  const t = (v ?? '').trim().toLowerCase()
  return t === '1' || t === 'true'
}

function num(v: string | null | undefined, fallback: number, min: number, max: number): number {
  const t = (v ?? '').trim()
  if (t === '') return fallback
  const n = Number(t)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function text(v: string | null | undefined, fallback: string, max: number): string {
  const t = (v ?? '').trim()
  return t === '' ? fallback : t.slice(0, max)
}

function date(v: string | null | undefined): Date | null {
  const t = (v ?? '').trim()
  if (t === '') return null
  const d = new Date(t)
  return Number.isNaN(d.getTime()) ? null : d
}

export function parseBotSettings(raw: Record<string, string | null | undefined>): BotSettings {
  const model = (raw.CHATBOT_MODEL ?? '').trim()
  return {
    app: on(raw.CHATBOT_APP),
    web: on(raw.CHATBOT_WEB),
    name: text(raw.CHATBOT_NAME, 'Bala Pasa Assistant', 40),
    greeting: text(raw.CHATBOT_GREETING, 'Hi! Ask me about products, delivery or your order.', 200),
    facts: (raw.CHATBOT_FACTS ?? '').slice(0, 4000),
    dailyCapUsd: num(raw.CHATBOT_DAILY_CAP_USD, 1, 0, 50),
    // Whole hours: the page offers whole numbers, and a stored 2.5 reads as 3.
    idleHours: Math.round(num(raw.CHATBOT_IDLE_HOURS, 6, 1, 72)),
    model: BOT_MODELS.includes(model) ? model : DEFAULT_MODEL,
    wa: on(raw.CHATBOT_WA),
    orderUpdates: on(raw.WA_ORDER_UPDATES),
    orderUpdatesSince: date(raw.WA_ORDER_UPDATES_SINCE),
    invoices: on(raw.WA_INVOICES),
    invoicesSince: date(raw.WA_INVOICES_SINCE),
    orders: on(raw.CHATBOT_ORDERS),
    orderMaxTotal: Math.round(num(raw.CHAT_ORDER_MAX_TOTAL, 10000, 100, 100000)),
    orderMaxPerDay: Math.round(num(raw.CHAT_ORDER_MAX_PER_DAY, 2, 1, 10)),
  }
}
