// A customer message arrives: store it, and either start the bot or tell staff.
import { after } from 'next/server'
import type { Message } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { pushToStaff, type PushPayload } from '@/lib/push'
import { botMayAnswer } from './rules'
import { parseBotSettings } from './settings'
import { spentToday } from './client'
import { runBot, loadBotSettings } from './run'
import { planIncoming } from './incoming-plan'

/**
 * Stores the customer's message. When the bot is to answer, the conversation is marked as
 * waiting and a run starts after the response; staff are not pushed. Otherwise staff get
 * `staffPush`, exactly as before the bot.
 *
 * One transaction: the conversation row is updated first (that takes its row lock, so a bot
 * reply being stored at the same moment is either fully before or fully after us), and only
 * then is the message inserted, with a time taken after the lock rather than the database
 * default (the transaction's start time, which could sort it before that bot reply).
 */
export async function recordIncoming(
  conv: { id: string; platform: string; botState: string },
  m: { text: string; mediaUrl: string | null },
  staffPush: PushPayload,
): Promise<Message> {
  // Slow reads happen before the lock. If they fail, the bot stays out and staff are told.
  let settings = parseBotSettings({})
  let spent = 0
  try {
    settings = await loadBotSettings()
    // With the bot off everywhere it cannot answer, so today's spend is not needed.
    if (settings.app || settings.web) spent = await spentToday(new Date())
  } catch (e) {
    console.error('[chat-bot] settings not read, staff answer', conv.id, e)
    settings = parseBotSettings({})
  }

  const { message, plan } = await prisma.$transaction(async (tx) => {
    const fresh = await tx.conversation.update({
      where: { id: conv.id },
      data: { staffUnread: { increment: 1 }, lastMessageAt: new Date() },
      select: { platform: true, botState: true, botPendingAt: true },
    })
    const plan = planIncoming(fresh, settings, spent, new Date(), botMayAnswer)
    if (plan.pendingAt) {
      await tx.conversation.update({ where: { id: conv.id }, data: { botPendingAt: plan.pendingAt } })
    }
    const message = await tx.message.create({
      data: {
        conversationId: conv.id,
        direction: 'IN',
        sender: 'CUSTOMER',
        content: m.text,
        mediaUrl: m.mediaUrl,
        mediaType: m.mediaUrl ? 'image' : null,
        status: 'SENT',
        createdAt: new Date(),
      },
    })
    return { message, plan }
  })

  if (plan.trigger) {
    try {
      after(() => runBot(conv.id).catch((e) => console.error('[chat-bot] run after message failed', conv.id, e)))
    } catch (e) {
      // The message is stored and waiting; the cron answers it.
      console.error('[chat-bot] run not scheduled', conv.id, e)
    }
  }
  if (plan.pushStaff) pushToStaff(staffPush).catch(() => {})
  return message
}
