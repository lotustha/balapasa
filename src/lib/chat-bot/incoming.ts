// A customer message arrives: store it, and either start the bot or tell staff.
import { after } from 'next/server'
import type { Conversation, Message, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { pushToStaff, type PushPayload } from '@/lib/push'
import { getSetting } from '@/lib/appSettings'
import { botMayAnswer, HANDOVER_LINE } from './rules'
import { parseBotSettings, type BotSettings } from './settings'
import { spentToday } from './client'
import { runBot, loadBotSettings, WHY } from './run'
import { planIncoming } from './incoming-plan'
import { deliver } from './senders'
import { alertStaff } from './handover'
import { isUniqueConflict } from '@/lib/app-chat'
import { agreedCode, confirmCode, justPlaced, parseDraft, plainYes } from './order-draft'
import { confirmDraft, toldSince } from './order-draft-server'
import { siteUrl } from './senders'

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
 *
 * `opts.onSite` (optional): sent from the website or the app, not from WhatsApp itself.
 */
export async function recordIncoming(
  conv: { id: string; platform: string; botState: string },
  m: { text: string; mediaUrl: string | null; clientId?: string | null },
  staffPush: PushPayload,
  opts: { noBot?: boolean; onSite?: boolean } = {},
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
  opts: { noBot?: boolean; onSite?: boolean } = {},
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

  // Chat ordering: only the customer's own yes to the summary (or CONFIRM <code>) places an order.
  const confirmSent = settings.orders ? confirmCode(m.text) : null
  const yesSent = settings.orders && !m.mediaUrl && plainYes(m.text)

  let stored
  try {
    stored = await prisma.$transaction(async (tx) => {
      const fresh = await tx.conversation.update({
        where: { id: conv.id },
        data: { staffUnread: { increment: 1 }, lastMessageAt: new Date() },
      })
      // "CONFIRM 4821" with chat ordering on is for the shop system, not the bot: it is answered below.
      // Only where this chat has an order waiting or placed and has not sent STOP; any other "confirm 1234" is
      // an ordinary message.
      const draft = confirmSent !== null && fresh.waOptOutAt === null ? parseDraft(fresh.draftOrder) : null
      let confirming = draft && (draft.shown || draft.placedOrderId || draft.claimedAt) ? confirmSent : null
      // A plain yes ("hunxa") counts only while the bot has the chat and its summary is the last thing
      // said. Read under the row lock, so no other message can slip in between.
      if (yesSent && fresh.waOptOutAt === null && fresh.botState === 'BOT') {
        const asked = parseDraft(fresh.draftOrder)
        const now = new Date()
        if (justPlaced(asked, now)) {
          // "hunxa", "confirm gardinus": the first placed the order, so the second is told that. The bot
          // stays out, or it could start the same order again before the answer is in the thread.
          confirming = PLACED_ALREADY
        } else if (asked.shown && (opts.onSite || !(await toldSince(tx, fresh, asked.phone, new Date(asked.shown.at))))) {
          confirming = agreedCode(m.text, asked, await tx.message.findMany({
            where: { conversationId: conv.id },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 6,
            select: { direction: true, sender: true, content: true, status: true, meta: true, createdAt: true },
          }), now, opts.onSite === true)
        }
      }
      const noBot = opts.noBot || confirming !== null || (fresh.platform === 'WHATSAPP' && fresh.waOptOutAt !== null)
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
      return { message, plan, fresh, confirming }
    })
  } catch (e) {
    // The same client id was stored at the same moment by another request: that one is the message.
    const winner = clientId && isUniqueConflict(e) ? await findByClientId(conv.id, clientId) : null
    if (winner) return { message: winner, created: false }
    throw e
  }
  const { message, plan, fresh, confirming } = stored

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
  if (confirming !== null) await answerConfirm(fresh, confirming, settings)
  return { message, created: true }
}

/**
 * Places the order the customer confirmed (or says why not) and writes the answer into the thread as
 * the assistant. It runs inside the request that brought the CONFIRM, so on the website the order
 * belongs to the signed-in account; from WhatsApp it is a guest order under the draft's phone. On
 * WhatsApp the answer is sent after the response: paced sends take seconds and the helper is waiting.
 * Never throws: the customer's message is already stored.
 */
async function answerConfirm(conv: Conversation, code: string, settings: BotSettings): Promise<void> {
  let answer: Awaited<ReturnType<typeof confirmDraft>>
  try {
    answer = await confirmDraft(conv.id, code, settings, await siteUrl())
  } catch (e) {
    console.error('[chat-order] confirm not answered', conv.id, e)
    await alertStaff(conv.id, 'A customer confirmed a chat order and it could not be handled. Please check Orders and reply.')
    return
  }
  const send = async () => {
    try {
      await deliver(conv, { sender: 'BOT', text: answer.text, meta: answer.meta })
    } catch (e) {
      console.error('[chat-order] confirm answer not sent', conv.id, e)
    }
    if (answer.alert) await alertStaff(conv.id, answer.alert)
  }
  if (conv.platform === 'WHATSAPP') {
    try {
      after(send)
      return
    } catch {
      // No request scope to defer in: send now.
    }
  }
  await send()
}

/** Matches no summary: confirmDraft answers it from the draft's state, which is "already placed". */
const PLACED_ALREADY = '0000'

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
