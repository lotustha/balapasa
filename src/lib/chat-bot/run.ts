// One bot run: claim a waiting conversation, answer it or hand it to a person, then release it.
import type { Conversation, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getSetting, getSettings } from '@/lib/appSettings'
import { CHAT_PLATFORM } from '@/lib/app-chat'
import { botMayAnswer, wantsPerson, claimable, requestTimeout, HANDOVER_LINE, handoverText, RUN_STALE_MS, RUN_BUDGET_MS } from './rules'
import { parseBotSettings, BOT_KEYS, type BotSettings } from './settings'
import { toTurns, systemPrompt, HISTORY_ROWS } from './turns'
import { converse, BotFailed, type Ask, type ToolCtx, type Usage } from './loop'
import { botTools, storeFacts } from './tools'
import { deliver } from './senders'
import { alertStaff } from './handover'
import { makeAsk, recordUsage, spentToday } from './client'
import { planAfterRun, type Ended } from './run-plan'
import { withoutVerify } from '@/lib/chat-link'

export type Outcome = 'replied' | 'handed_over' | 'skipped' | 'dropped'
type Deps = { ask?: Ask; now?: () => Date }
/** What a run spent, recorded once the run is over whatever happened. */
type Spend = { model: string; usage: Usage[]; replied: boolean }

// Shown to staff in the "Chat needs you" alert.
export const WHY = {
  asked: 'The customer asked for a person',
  failed: 'The assistant could not answer',
  cap: 'Daily spending limit reached',
  nokey: 'No Anthropic key is saved',
  unsent: 'The reply could not be sent on WhatsApp',
} as const

function why(ended: Ended): string {
  if (typeof ended === 'string') return WHY[ended]
  return ended.handOver ?? WHY.failed
}

/** Stop waiting for the bot, unless a newer customer message has arrived meanwhile. */
async function clearPending(id: string, before: Date): Promise<boolean> {
  const r = await prisma.conversation.updateMany({ where: { id, botPendingAt: before }, data: { botPendingAt: null } })
  return r.count > 0
}

/** The bot's settings as saved in admin settings. */
export async function loadBotSettings(): Promise<BotSettings> {
  return parseBotSettings(await getSettings(BOT_KEYS))
}

export async function runBot(conversationId: string, deps: Deps = {}): Promise<Outcome> {
  const first = await runOnce(conversationId, deps)
  if (!first.again) return first.outcome
  const second = await runOnce(conversationId, deps)
  return first.outcome !== 'skipped' ? first.outcome : second.outcome
}

/**
 * The ask, held to the run's deadline whatever it is (a real client or an injected one). The timer is
 * the whole budget left, not one request's cap: the real client times each request itself and may
 * retry a failed one inside this window.
 */
function bounded(ask: Ask, deadline: number, clock: () => Date): Ask {
  return async (req) => {
    const at = clock().getTime()
    if (requestTimeout(deadline, at) === null) throw new BotFailed('run deadline reached', [])
    const timeout = deadline - at
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new BotFailed('run deadline reached', [])), timeout)
    })
    try {
      return await Promise.race([ask(req), late])
    } finally {
      clearTimeout(timer)
    }
  }
}

async function runOnce(id: string, deps: Deps): Promise<{ outcome: Outcome; again: boolean }> {
  const clock = deps.now ?? (() => new Date())
  const claimedAt = clock()

  // 1. Claim: only one run at a time, and a run that died is taken over after RUN_STALE_MS.
  const claim = await prisma.conversation.updateMany({
    where: {
      id,
      botPendingAt: { not: null },
      OR: [{ botRunAt: null }, { botRunAt: { lt: new Date(claimedAt.getTime() - RUN_STALE_MS) } }],
    },
    data: { botRunAt: claimedAt },
  })
  if (claim.count === 0) return { outcome: 'skipped', again: false }

  const spend: Spend = { model: '', usage: [], replied: false }
  let outcome: Outcome
  try {
    outcome = await answer(id, deps, claimedAt, spend)
  } catch (e) {
    // Nothing was sent and botPendingAt is left set, so a repeat or the cron tries again.
    console.error('[chat-bot] run error', id, e)
    outcome = 'dropped'
  } finally {
    // 6. Release our own claim only (a later run may have taken over a stale one), then record cost.
    await prisma.conversation
      .updateMany({ where: { id, botRunAt: claimedAt }, data: { botRunAt: null } })
      .catch((e) => console.error('[chat-bot] release failed', id, e))
    if (spend.usage.length > 0 || spend.replied) {
      await recordUsage(spend.model, spend.usage, spend.replied, claimedAt)
        .catch((e) => console.error('[chat-bot] usage not recorded', id, e))
    }
  }

  // A newer message arrived during the run (even while our reply was being delivered): answer it
  // now rather than wait for the cron. After a reply pending is null, after a handover the chat is HUMAN.
  const now = await prisma.conversation
    .findUnique({ where: { id }, select: { botState: true, botPendingAt: true, botRunAt: true } })
    .catch(() => null)
  return { outcome, again: !!now && now.botState === 'BOT' && claimable(now, clock()) }
}

async function answer(id: string, deps: Deps, claimedAt: Date, spend: Spend): Promise<Outcome> {
  // 2. Load the conversation (its botPendingAt is the mark a newer message is measured against),
  //    then the settings, today's spend and the history.
  const conv = await prisma.conversation.findUnique({ where: { id } })
  if (!conv?.botPendingAt) return 'skipped'
  const before = conv.botPendingAt
  const s = await loadBotSettings()
  spend.model = s.model
  // A chat that sent STOP is never answered automatically (staff replies from the inbox still go).
  const may = botMayAnswer({ ...conv, optedOut: conv.waOptOutAt !== null }, s, await spentToday(claimedAt))
  if (!may.answer && may.why !== 'cap') {
    await clearPending(id, before)
    return 'skipped'
  }

  // A Verify message is never a question: a website question moved in after it is the newest one.
  const rows = withoutVerify((await prisma.message.findMany({
    where: { conversationId: id },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: HISTORY_ROWS,
    select: { direction: true, content: true, mediaUrl: true, sender: true },
  })).reverse())
  const turns = toTurns(rows, HANDOVER_LINE)
  const newest = rows[rows.length - 1]
  // Only a customer message is answered; never reply to our own last message.
  if (!newest || newest.direction !== 'IN' || turns[turns.length - 1]?.role !== 'user') {
    await clearPending(id, before)
    return 'skipped'
  }

  let ended: Ended
  if (!may.answer) {
    ended = 'cap'
  } else if (wantsPerson(newest.content)) {
    // 3. The customer asked for a person: no model call.
    ended = 'asked'
  } else {
    // 4. Ask the model.
    const key = deps.ask ? null : await getSetting('ANTHROPIC_API_KEY')
    const deadline = claimedAt.getTime() + RUN_BUDGET_MS
    const clock = deps.now ?? (() => new Date())
    const base = deps.ask ?? (key ? makeAsk(s.model, key, { deadline, now: () => clock().getTime() }) : null)
    const ask = base && bounded(base, deadline, clock)
    if (!ask) {
      ended = 'nokey'
    } else {
      const app = conv.platform === CHAT_PLATFORM
      // On an app thread the orders tools trust the account and its profile phone only: the details
      // form's mobile (kept on the thread for the prompt and the WhatsApp link) is typed, not proven.
      const phone = app
        ? (await prisma.profile.findUnique({ where: { id: conv.customerId }, select: { phone: true } }))?.phone ?? null
        : conv.customerPhone
      const ctx: ToolCtx = { conversationId: id, platform: conv.platform, userId: app ? conv.customerId : null, phone }
      // The shop facts come from the shop's own settings, never from a hand-written box.
      const system = systemPrompt({ ...s, facts: await storeFacts().catch(() => '') }, { signedIn: app, name: conv.customerName, platform: conv.platform,
        phone: conv.customerPhone, address: conv.customerAddress })
      try {
        const tools = botTools({ orders: s.orders ? { maxTotal: s.orderMaxTotal, maxPerDay: s.orderMaxPerDay } : null })
        const result = await converse(ask, tools, system, turns, ctx, { deadline, now: () => clock().getTime() })
        spend.usage = result.usage
        ended = result
      } catch (e) {
        if (e instanceof BotFailed) spend.usage = e.usage
        console.warn('[chat-bot] run failed', id, (e as Error)?.message ?? e)
        ended = 'failed'
      }
    }
  }

  // 5. Re-read and decide. Sending is guarded: in one transaction, a conditional update on the
  //    conversation (still the bot's, no newer message) takes the row lock, then the bot row is written.
  //    A staff reply or a second message landing at any moment before that means nothing is sent.
  let after: Conversation | null
  try {
    after = await prisma.conversation.findUnique({ where: { id } })
  } catch (e) {
    console.error('[chat-bot] re-read failed', id, e)
    return handOverOnce(conv, before, WHY.failed, false)
  }
  if (!after) return 'dropped'
  const plan = planAfterRun({ botPendingAt: before }, after, ended)
  if (plan.do === 'drop') return 'dropped'

  if (plan.do === 'send') {
    try {
      const sent = await deliver(after, { sender: 'BOT', text: plan.text, meta: plan.meta }, {
        guard: async (tx) => (await tx.conversation.updateMany({
          where: { id, botState: 'BOT', botPendingAt: before, waOptOutAt: null },
          data: { botPendingAt: null },
        })).count > 0,
      })
      if (!sent) return 'dropped'
      // The linked number could not send it (over the hourly cap, disconnected): a person takes over,
      // once. The hand-over line may fail the same way; it is stored and nothing retries it.
      // A thread a website or app chat is linked to keeps the bot: the reply is stored and shows there,
      // so staff are told without the website losing its answers.
      if (sent.status === 'FAILED') {
        if (await prisma.conversation.count({ where: { linkedToId: id } }) === 0) return handOverOnce(after, before, WHY.unsent, true)
        await alertStaff(id, WHY.unsent)
      }
      spend.replied = true
      return 'replied'
    } catch (e) {
      console.error('[chat-bot] reply not sent', id, e)
      return handOverOnce(after, before, WHY.failed, true)
    }
  }
  return handOverOnce(after, before, why(ended), false, plan.say, plan.first)
}

/**
 * The chat becomes a person's in the same transaction that stores the handover line, so the line
 * is said at most once and never after staff or a newer message. Staff are alerted without touching
 * state again. On any error nothing changes, botPendingAt stays set and a later run retries.
 * `afterSend`: a half-done send may already have cleared botPendingAt.
 */
async function handOverOnce(conv: Conversation, before: Date, reason: string, afterSend: boolean, say = true, first?: string): Promise<Outcome> {
  const pending: Prisma.ConversationWhereInput = afterSend
    ? { OR: [{ botPendingAt: before }, { botPendingAt: null }] }
    : { botPendingAt: before }
  try {
    const take = (extra: Prisma.ConversationWhereInput) => async (tx: Prisma.TransactionClient) => (await tx.conversation.updateMany({
      where: { id: conv.id, botState: 'BOT', ...pending, ...extra },
      data: { botState: 'HUMAN', humanSince: new Date(), botPendingAt: null },
    })).count > 0
    // The line is said only to a chat that has not sent STOP, checked under the row lock (a STOP can
    // land while a failing send is still being paced). Otherwise the chat is taken silently.
    let won = say && (await deliver(conv, { sender: 'BOT', text: handoverText(first) }, { guard: take({ waOptOutAt: null }) })) !== null
    if (!won) won = await take({})(prisma)
    if (!won) return 'dropped'
  } catch (e) {
    console.error('[chat-bot] handover failed', conv.id, e)
    return 'dropped'
  }
  await alertStaff(conv.id, reason)
  return 'handed_over'
}
