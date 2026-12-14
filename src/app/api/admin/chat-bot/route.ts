import { NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { getSetting, setSetting } from '@/lib/appSettings'
import { loadBotSettings } from '@/lib/chat-bot/run'
import { parseBotSettings, BOT_KEYS } from '@/lib/chat-bot/settings'
import { nepalDay } from '@/lib/chat-bot/rules'
import { bodyToRaw, rawFromSettings } from '@/lib/chat-bot/admin-view'

export const dynamic = 'force-dynamic'

// The chat bot's settings page. The Anthropic key is never returned or written here: only whether
// one is saved (the same read the bot makes before it answers).
async function state() {
  const [settings, key, usage] = await Promise.all([
    loadBotSettings(),
    getSetting('ANTHROPIC_API_KEY'),
    prisma.botUsage.findUnique({ where: { day: nepalDay(new Date()) }, select: { replies: true, costMicros: true } }),
  ])
  return {
    settings,
    keySet: Boolean(key),
    today: { replies: usage?.replies ?? 0, costUsd: (usage?.costMicros ?? 0) / 1e6 },
  }
}

export async function GET() {
  const auth = await requireRole('MANAGER')
  if ('error' in auth) return auth.error
  try {
    return Response.json(await state())
  } catch {
    return Response.json({ error: 'Could not load the chat bot settings. Try again.' }, { status: 500 })
  }
}

// PUT: the BotSettings fields in the body, laid over what is saved, cleaned by parseBotSettings;
// exactly the CHATBOT_* keys are stored, as the parser returned them. Nothing else is ever written.
export async function PUT(req: NextRequest) {
  const auth = await requireRole('MANAGER')
  if ('error' in auth) return auth.error
  const body = await req.json().catch(() => null)
  try {
    const raw = bodyToRaw(body, await loadBotSettings())
    if (!raw) return Response.json({ error: 'Nothing to save.' }, { status: 400 })
    const stored = rawFromSettings(parseBotSettings(raw))
    for (const key of BOT_KEYS) await setSetting(key, stored[key])
    // The website bubble's switch, name and greeting are public site settings: cached pages catch up,
    // as they do when the same keys are saved from Settings.
    revalidatePath('/', 'layout')
    return Response.json(await state())
  } catch {
    return Response.json({ error: 'Could not save. Check the connection and try again.' }, { status: 500 })
  }
}
