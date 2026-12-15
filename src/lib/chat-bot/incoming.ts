// A customer message arrives: store it, and either start the bot or tell staff.
import { after } from 'next/server'
import type { Conversation, Message, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { pushToStaff, type PushPayload } from '@/lib/push'
import { getSetting } from '@/lib/appSettings'
import { botMayAnswer, HANDOVER_LINE } from './rules'
import { parseBotSettings } from './settings'
import { spentToday } from './client'
import { runBot, loadBotSettings, WHY } from './run'
import { planIncoming } from './incoming-plan'
import { deliver } from './senders'
import { alertStaff } from './handover'

/**
 * Stores the customer's message. When the bot is to answer, the conversation is marked as
 * waiting and a run starts after the response; staff are not pushed. When the bot is on for this
 * platform but cannot answer (today's limit reached, no key saved), the handover line is said once
 * and staff are alerted (`handOverNow`). Otherwise staff get `staffPush`, exactly as before the bot.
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
  let keySet = false
  try {
    settings = await loadBotSettings()
    // With the bot off everywhere it cannot answer, so today's spend and the key are not needed.
    if (settings.app || settings.web) {
      spent = await spentToday(new Date())
      keySet = Boolean(await getSetting('ANTHROPIC_API_KEY'))
    }
  } catch (e) {
    console.error('[chat-bot] settings not read, staff answer', conv.id, e)
    settings = parseBotSettings({})
  }

  const { message, plan, fresh } = await prisma.$transaction(async (tx) => {
    const fresh = await tx.conversation.update({
      where: { id: conv.id },
      data: { staffUnread: { increment: 1 }, lastMessageAt: new Date() },
    })
    const plan = planIncoming(fresh, settings, spent, new Date(), botMayAnswer, keySet)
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
    return { message, plan, fresh }
  })

  if (plan.trigger) {
    try {
      after(() => runBot(conv.id).catch((e) => console.error('[chat-bot] run after message failed', conv.id, e)))
    } catch (e) {
      // The message is stored and waiting; the cron answers it.
      console.error('[chat-bot] run not scheduled', conv.id, e)
    }
  }
  if (plan.handover) await handOverNow(fresh, WHY[plan.handover], staffPush)
  if (plan.pushStaff) pushToStaff(staffPush).catch(() => {})
  return message
}

/**
 * The handover line, through the same guarded send a run's handover uses: in one transaction under
 * the conversation row lock, the chat becomes a person's only if it is still the bot's, and only then
 * is the line stored (and, for the app, pushed). A second message, or a staff reply, landing first
 * means no line. If the line cannot be sent, staff still get the plain message push.
 */
async function handOverNow(conv: Conversation, why: string, staffPush: PushPayload): Promise<void> {
  try {
    const guard = async (tx: Prisma.TransactionClient) => (await tx.conversation.updateMany({
      where: { id: conv.id, botState: 'BOT' },
      data: { botState: 'HUMAN', humanSince: new Date(), botPendingAt: null },
    })).count > 0
    const said = await deliver(conv, { sender: 'BOT', text: HANDOVER_LINE }, { guard })
    if (said) await alertStaff(conv.id, why)
  } catch (e) {
    console.error('[chat-bot] handover line not sent', conv.id, e)
    pushToStaff(staffPush).catch(() => {})
  }
}
