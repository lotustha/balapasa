// For the staff inbox: whether the bot can answer a platform's chats right now. Read once per request.
import { getSetting } from '@/lib/appSettings'
import { loadBotSettings } from './run'
import { spentToday } from './client'
import { botOn } from './rules'

export async function botOnFor(now: Date = new Date()): Promise<(platform: string) => boolean> {
  try {
    const [settings, key] = await Promise.all([loadBotSettings(), getSetting('ANTHROPIC_API_KEY')])
    // With the bot off everywhere, today's spend is not needed.
    const spent = settings.app || settings.web ? await spentToday(now) : 0
    return (platform) => botOn(platform, settings, Boolean(key), spent)
  } catch (e) {
    // Settings not read: the bot hands every chat to staff then, so the inbox says it is off.
    console.error('[chat-bot] inbox could not read the bot settings', e)
    return () => false
  }
}
