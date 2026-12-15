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
import { isUniqueConflict } from '@/lib/app-chat'

/**
 * The message already stored in this conversation under the sender's client id, or null. A POST
 * that repeats a client id gets this back and nothing else happens.
 */
export async function findByClientId(conversationId: string, clientId: string | null | undefined): Promise<Message | null> {
  if (!clientId) return null
  return prisma.message.findFirst({ where: { conversationId, clientId } })
}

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
 *
 * `clientId` (optional): the sender's own id for the message. One already stored in this
 * conversation is returned as it is, and nothing else happens: no second row, no unread bump, no
 * bot run, no staff alert. Two such writes at the same moment meet at the unique index on
 * (conversation_id, client_id): the second insert fails, its whole transaction (the unread bump and
 * the bot's waiting mark too) is rolled back, and the first one's row is returned.
 *
 * `opts.noBot` (optional): the bot stays out of this message whatever its switches say, and staff
 * are pushed as before the bot (a WhatsApp STOP or START, or a chat that has opted out). A WhatsApp
 * chat found opted out under the row lock is treated the same way.
 */
export async function recordIncoming(
  conv: { id: string; platform: string; botState: string },
  m: { text: string; mediaUrl: string | null; clientId?: string | null },
  staffPush: PushPayload,
  opts: { noBot?: boolean } = {},
): Promise<Message> {
  return (await recordIncomingResult(conv, m, staffPush, opts)).message
}

/**
 * `recordIncoming`, also telling whether this call stored the message (`created: false` when the
 * client id was already in the thread, including when another request stored it at the same moment).
 */
export async function recordIncomingResult(
  conv: { id: string; platform: string; botState: string },
  m: { text: string; mediaUrl: string | null; clientId?: string | null },
  staffPush: PushPayload,
  opts: { noBot?: boolean } = {},
): Promise<{ message: Message; created: boolean }> {
  const clientId = m.clientId || null
  const already = await findByClientId(conv.id, clientId)
  if (already) return { message: already, created: false }

  // Slow reads happen before the lock. If they fail, the bot stays out and staff are told.
  let settings = parseBotSettings({})
  let spent = 0
  let keySet = false
  try {
    settings = await loadBotSettings()
    // With the bot off everywhere it cannot answer, so today's spend and the key are not needed.
    if (settings.app || settings.web || settings.wa) {
      spent = await spentToday(new Date())
      keySet = Boolean(await getSetting('ANTHROPIC_API_KEY'))
    }
  } catch (e) {
    console.error('[chat-bot] settings not read, staff answer', conv.id, e)
    settings = parseBotSettings({})
  }

  let stored
  try {
    stored = await prisma.$transaction(async (tx) => {
      const fresh = await tx.conversation.update({
        where: { id: conv.id },
        data: { staffUnread: { increment: 1 }, lastMessageAt: new Date() },
      })
      const noBot = opts.noBot || (fresh.platform === 'WHATSAPP' && fresh.waOptOutAt !== null)
      const plan = planIncoming(fresh, settings, spent, new Date(), noBot ? botStaysOut : botMayAnswer, keySet)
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
          clientId,
          createdAt: new Date(),
        },
      })
      return { message, plan, fresh }
    })
  } catch (e) {
    // The same client id was stored at the same moment by another request: that one is the message.
    const winner = clientId && isUniqueConflict(e) ? await findByClientId(conv.id, clientId) : null
    if (winner) return { message: winner, created: false }
    throw e
  }
  const { message, plan, fresh } = stored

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
  return { message, created: true }
}

/** For a message the bot must not answer: as if its switch were off, so staff are pushed. */
const botStaysOut: typeof botMayAnswer = () => ({ answer: false, why: 'off' })

/**
 * The handover line, through the same guarded send a run's handover uses: in one transaction under
 * the conversation row lock, the chat becomes a person's only if it is still the bot's, and only then
 * is the line stored (and, for the app, pushed). A second message, or a staff reply, landing first
 * means no line. If the line cannot be sent, staff still get the plain message push.
 */
async function handOverNow(conv: Conversation, why: string, staffPush: PushPayload): Promise<void> {
  try {
    const take = (extra: Prisma.ConversationWhereInput) => async (tx: Prisma.TransactionClient) => (await tx.conversation.updateMany({
      where: { id: conv.id, botState: 'BOT', ...extra },
      data: { botState: 'HUMAN', humanSince: new Date(), botPendingAt: null },
    })).count > 0
    // No line to a chat that sent STOP: then the chat is taken silently and staff are still alerted once.
    const said = (await deliver(conv, { sender: 'BOT', text: HANDOVER_LINE }, { guard: take({ waOptOutAt: null }) })) !== null
    if (said || await take({})(prisma)) await alertStaff(conv.id, why)
  } catch (e) {
    console.error('[chat-bot] handover line not sent', conv.id, e)
    pushToStaff(staffPush).catch(() => {})
  }
}
