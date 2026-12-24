import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { getSetting, setSettings } from '@/lib/appSettings'
import { loadBotSettings } from '@/lib/chat-bot/run'
import { parseBotSettings, BOT_KEYS } from '@/lib/chat-bot/settings'
import { nepalDay } from '@/lib/chat-bot/rules'
import { bodyToRaw, rawFromSettings, sinceOnSave, type WaLink } from '@/lib/chat-bot/admin-view'
import { waBot, waBotConfigured, type WaBotStatus } from '@/lib/wa-bot'

export const dynamic = 'force-dynamic'

// Whether the linked WhatsApp number is connected. The page must load when the helper is down or
// slow, so this waits at most a few seconds and never throws.
const WA_STATUS_WAIT_MS = 4000
async function waLink(): Promise<WaLink> {
  if (!waBotConfigured()) return { state: 'unset', me: null }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), WA_STATUS_WAIT_MS) })
  let r
  try {
    r = await Promise.race([waBot<WaBotStatus>('/status').catch(() => null), timeout])
  } finally {
    clearTimeout(timer)
  }
  return r?.ok && r.data.connected ? { state: 'connected', me: r.data.me ?? null } : { state: 'disconnected', me: null }
}

// The chat bot's settings page. The Anthropic key is never returned or written here: only whether
// one is saved (the same read the bot makes before it answers).
async function state() {
  const [settings, key, usage, wa] = await Promise.all([
    loadBotSettings(),
    getSetting('ANTHROPIC_API_KEY'),
    prisma.botUsage.findUnique({ where: { day: nepalDay(new Date()) }, select: { replies: true, costMicros: true } }),
    waLink(),
  ])
  return {
    settings,
    keySet: Boolean(key),
    today: { replies: usage?.replies ?? 0, costUsd: (usage?.costMicros ?? 0) / 1e6 },
    wa,
  }
}

export async function GET() {
  const auth = await requireRole('MANAGER')
  if ('error' in auth) return auth.error
  try {
    // canSaveKey: the key lives in Settings → AI, which only ADMIN can open.
    return Response.json({ ...(await state()), canSaveKey: auth.user.role === 'ADMIN' })
  } catch {
    return Response.json({ error: 'Could not load the chat bot settings. Try again.' }, { status: 500 })
  }
}

// PUT: the BotSettings fields in the body, laid over what is saved, cleaned by parseBotSettings;
// exactly the bot's keys are stored, as the parser returned them. Nothing else is ever written.
// WA_ORDER_UPDATES_SINCE (and WA_INVOICES_SINCE, the same way) is never taken from the body: it is set to now whenever order updates are
// turned on (first time, or off -> on), and kept while they stay on or are turned off.
export async function PUT(req: NextRequest) {
  const auth = await requireRole('MANAGER')
  if ('error' in auth) return auth.error
  const body = await req.json().catch(() => null)
  try {
    const current = await loadBotSettings()
    const raw = bodyToRaw(body, current)
    if (!raw) return Response.json({ error: 'Nothing to save.' }, { status: 400 })
    const next = parseBotSettings(raw)
    const now = new Date()
    const stored = rawFromSettings({
      ...next,
      orderUpdatesSince: sinceOnSave(current.orderUpdatesSince, current.orderUpdates, next.orderUpdates, now),
      invoicesSince: sinceOnSave(current.invoicesSince, current.invoices, next.invoices, now),
    })
    await setSettings(BOT_KEYS.map(key => [key, stored[key]]))
    return Response.json({ ...(await state()), canSaveKey: auth.user.role === 'ADMIN' })
  } catch {
    return Response.json({ error: 'Could not save. Check the connection and try again.' }, { status: 500 })
  }
}
