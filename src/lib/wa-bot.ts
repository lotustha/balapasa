// Server-side client for the local WhatsApp bot service (tools/wa-notifier). The service only
// listens on 127.0.0.1, so these calls work on the server that runs it and nowhere else.

export interface WaBotStatus {
  connected: boolean
  me: string | null
  pairing: { number: string; code: string; requestedAt: string } | null
  qr: string | null
  commanders: string[]
}

export type WaBotResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string }

export function waBotConfigured(): boolean {
  return Boolean(process.env.WA_NOTIFY_URL && process.env.WA_NOTIFY_TOKEN)
}

export async function waBot<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<WaBotResult<T>> {
  if (!waBotConfigured()) return { ok: false, status: 503, error: 'The WhatsApp bot is not set up on this server.' }
  try {
    const res = await fetch(`${process.env.WA_NOTIFY_URL!.replace(/\/$/, '')}${path}`, {
      method: init.method ?? 'GET',
      headers: { Authorization: `Bearer ${process.env.WA_NOTIFY_TOKEN}`, 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: 'no-store',
      signal: AbortSignal.timeout(40_000),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return { ok: false, status: res.status, error: (data as { error?: string }).error ?? `Bot service answered ${res.status}` }
    return { ok: true, data: data as T }
  } catch (e) {
    // Timed out: the helper has the request and may still finish it, unlike a helper that is not there.
    if (e instanceof Error && e.name === 'TimeoutError') return { ok: false, status: 504, error: 'The WhatsApp bot service took too long to answer.' }
    return { ok: false, status: 502, error: 'The WhatsApp bot service is not running.' }
  }
}

const OLD_HELPER_ERROR = /no valid recipient/i
let warnedOldHelper = false

/**
 * Sends `text` to a customer's WhatsApp chat from the linked number, paced like a person (typing
 * first) and counted against the helper's hourly caps. `id` is WhatsApp's id for the sent message.
 * Failures come back as the helper gave them: 400 a bad chat id, 429 over the hourly cap, 503 not
 * connected, 502 helper not running. An out-of-date helper comes back as 503 (see below).
 */
export async function waSendLinked(jid: string, text: string): Promise<{ ok: true; id: string | null } | { ok: false; status: number; error: string }> {
  // `to: '-'` is for a helper still running the code from before customer chat (not restarted
  // after a deploy). That helper reads only `{ text, to }`, and with no `to` it sends to every
  // commanding (staff) number and answers 200. Given '-', its normalizeNumber returns null, so it
  // answers 400 "No valid recipient" and sends nothing. The current helper reads `jid` first and
  // never looks at `to` when `jid` is given.
  const r = await waBot<{ sent?: number; ids?: unknown[] }>('/send', { method: 'POST', body: { jid, to: '-', text, paced: true } })
  if (!r.ok) {
    // Only the old helper says "No valid recipient" here. Callers treat a 400 as a bad chat id (an
    // order would be marked told without a message), so this goes back as 503: not sent, try later.
    if (r.status === 400 && OLD_HELPER_ERROR.test(r.error)) {
      if (!warnedOldHelper) {
        warnedOldHelper = true
        console.warn('[wa-bot] WhatsApp helper is out of date: restart balapasa-wa (pm2 restart balapasa-wa --update-env)')
      }
      return { ok: false, status: 503, error: 'WhatsApp helper is out of date: restart balapasa-wa' }
    }
    return r
  }
  const id = Array.isArray(r.data.ids) && typeof r.data.ids[0] === 'string' ? r.data.ids[0] : null
  return { ok: true, id }
}

/**
 * Sends a PDF with a caption to a customer's WhatsApp chat, paced and capped like `waSendLinked`.
 * 404 means the helper still runs code from before this existed; nothing was sent.
 */
export async function waSendDocument(jid: string, doc: { caption: string; fileName: string; data: Buffer }): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const r = await waBot('/send-document', { method: 'POST', body: { jid, caption: doc.caption, fileName: doc.fileName, data: doc.data.toString('base64') } })
  return r.ok ? { ok: true } : r
}

/**
 * Asks WhatsApp whether a Nepal mobile number (10 digits) has an account. Failures come back as
 * the helper gave them: 503 not connected, 502 helper not running, 400 invalid number.
 */
export async function waOnWhatsApp(phone10: string): Promise<{ ok: true; onWhatsApp: boolean } | { ok: false; status: number; error: string }> {
  const r = await waBot<{ onWhatsApp?: boolean }>('/check-number', { method: 'POST', body: { number: '977' + phone10 } })
  if (!r.ok) return r
  return { ok: true, onWhatsApp: r.data.onWhatsApp === true }
}

export function waBotResponse<T>(result: WaBotResult<T>): Response {
  return result.ok ? Response.json(result.data) : Response.json({ error: result.error }, { status: result.status })
}

export interface OrderAlert {
  code: string
  express: boolean
  customer: string
  phone: string
  total: number
  paymentMethod: string
  shipping: string | null
  address: string
  items: { name: string; quantity: number }[]
  adminUrl: string
}

const MAX_ALERT_ITEMS = 8

export function newOrderText(o: OrderAlert): string {
  const shown = o.items.slice(0, MAX_ALERT_ITEMS).map(i => `- ${i.quantity} x ${i.name.slice(0, 70)}`)
  if (o.items.length > MAX_ALERT_ITEMS) shown.push(`- and ${o.items.length - MAX_ALERT_ITEMS} more`)
  return [
    o.express ? `NEW EXPRESS ORDER ${o.code} (dispatch today)` : `NEW ORDER ${o.code}`,
    `${o.customer}, ${o.phone}`,
    `Rs. ${Math.round(o.total).toLocaleString('en-IN')} | ${o.paymentMethod}${o.shipping ? ` | ${o.shipping}` : ''}`,
    o.address,
    '',
    ...shown,
    '',
    o.adminUrl,
  ].join('\n')
}

// Tells the bot's commanding numbers about a new order. Never throws and never delays the checkout.
export async function sendOrderAlert(order: OrderAlert): Promise<void> {
  if (!waBotConfigured()) return
  const result = await waBot('/send', { method: 'POST', body: { text: newOrderText(order) } })
  if (!result.ok) console.warn('[orders] WhatsApp order alert not sent:', result.error)
}
