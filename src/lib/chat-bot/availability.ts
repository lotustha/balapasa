// For the staff inbox: whether the bot can answer a platform's chats right now. Read once per request.
import { getSettings } from '@/lib/appSettings'
import { parseBotSettings, BOT_KEYS } from './settings'
import { spentToday } from './client'
import { botOn } from './rules'

export async function botOnFor(now: Date = new Date()): Promise<(platform: string) => boolean> {
  try {
    // The eight bot settings and the key in one read.
    const raw = await getSettings([...BOT_KEYS, 'ANTHROPIC_API_KEY'])
    const settings = parseBotSettings(raw)
    const key = raw.ANTHROPIC_API_KEY
    // With the bot off everywhere, today's spend is not needed.
    const spent = settings.app || settings.web ? await spentToday(now) : 0
    return (platform) => botOn(platform, settings, Boolean(key), spent)
  } catch (e) {
    // Settings not read: the bot hands every chat to staff then, so the inbox says it is off.
    console.error('[chat-bot] inbox could not read the bot settings', e)
    return () => false
  }
}
