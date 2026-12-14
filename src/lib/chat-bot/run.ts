// One bot run: claim a waiting conversation, answer it or hand it to a person, then release it.
import { prisma } from '@/lib/prisma'
import { getSetting } from '@/lib/appSettings'
import { CHAT_PLATFORM } from '@/lib/app-chat'
import { botMayAnswer, wantsPerson, claimable, HANDOVER_LINE, RUN_STALE_MS } from './rules'
import { parseBotSettings, BOT_KEYS } from './settings'
import { toTurns, systemPrompt, HISTORY_ROWS } from './turns'
import { converse, BotFailed, type Ask, type ToolCtx, type Usage } from './loop'
import { botTools } from './tools'
import { deliver } from './senders'
import { handOver } from './handover'
import { makeAsk, recordUsage, spentToday } from './client'
import { planAfterRun, type Ended } from './run-plan'

export type Outcome = 'replied' | 'handed_over' | 'skipped' | 'dropped'
type Deps = { ask?: Ask; now?: () => Date }
/** What a run spent, recorded once the run is over whatever happened. */
type Spend = { model: string; usage: Usage[]; replied: boolean }

// Shown to staff in the "Chat needs you" alert.
const WHY = {
  asked: 'The customer asked for a person',
  failed: 'The assistant could not answer',
  cap: 'Daily spending limit reached',
  nokey: 'No Anthropic key is saved',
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

export async function runBot(conversationId: string, deps: Deps = {}): Promise<Outcome> {
  const first = await runOnce(conversationId, deps)
  if (!first.again) return first.outcome
  return (await runOnce(conversationId, deps)).outcome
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
  const now = await prisma.conversation.findUnique({ where: { id }, select: { botState: true, botPendingAt: true, botRunAt: true } })
  return { outcome, again: !!now && now.botState === 'BOT' && claimable(now, clock()) }
}

async function answer(id: string, deps: Deps, claimedAt: Date, spend: Spend): Promise<Outcome> {
  // 2. Load the conversation (its botPendingAt is the mark a newer message is measured against),
  //    then the settings, today's spend and the history.
  const conv = await prisma.conversation.findUnique({ where: { id } })
  if (!conv?.botPendingAt) return 'skipped'
  const before = conv.botPendingAt
  const raw = Object.fromEntries(await Promise.all(BOT_KEYS.map(async (k) => [k, await getSetting(k)] as const)))
  const s = parseBotSettings(raw)
  spend.model = s.model
  const may = botMayAnswer(conv, s, await spentToday(claimedAt))
  if (!may.answer && may.why !== 'cap') {
    await clearPending(id, before)
    return 'skipped'
  }

  const rows = (await prisma.message.findMany({
    where: { conversationId: id },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: HISTORY_ROWS,
    select: { direction: true, content: true, mediaUrl: true },
  })).reverse()
  const turns = toTurns(rows)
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
    const ask = deps.ask ?? (key ? makeAsk(s.model, key) : null)
    if (!ask) {
      ended = 'nokey'
    } else {
      const app = conv.platform === CHAT_PLATFORM
      const ctx: ToolCtx = { conversationId: id, platform: conv.platform, userId: app ? conv.customerId : null, phone: conv.customerPhone }
      const system = systemPrompt(s, { signedIn: app, name: conv.customerName, platform: conv.platform })
      try {
        const result = await converse(ask, botTools(), system, turns, ctx)
        spend.usage = result.usage
        ended = result
      } catch (e) {
        if (e instanceof BotFailed) spend.usage = e.usage
        console.warn('[chat-bot] run failed', id, (e as Error)?.message ?? e)
        ended = 'failed'
      }
    }
  }

  // 5. Re-read and decide. The conditional update is the commit point: it succeeds only if the
  //    chat is still the bot's and no newer message has arrived, so a staff reply or a second
  //    message landing at any moment before it means nothing is sent.
  const after = await prisma.conversation.findUnique({ where: { id } })
  if (!after) return 'dropped'
  const plan = planAfterRun({ botPendingAt: before }, after, ended)
  if (plan.do === 'drop') return 'dropped'

  if (plan.do === 'send') {
    const won = await prisma.conversation.updateMany({
      where: { id, botState: 'BOT', botPendingAt: before },
      data: { botPendingAt: null },
    })
    if (won.count === 0) return 'dropped'
    await deliver(after, { sender: 'BOT', text: plan.text, meta: plan.meta })
    spend.replied = true
    return 'replied'
  }

  // Handover: the chat becomes a person's before the line goes out, so the line is said once.
  const won = await prisma.conversation.updateMany({
    where: { id, botState: 'BOT', botPendingAt: before },
    data: { botState: 'HUMAN', humanSince: new Date(), botPendingAt: null },
  })
  if (won.count === 0) return 'dropped'
  try {
    if (plan.say) await deliver(after, { sender: 'BOT', text: HANDOVER_LINE })
  } catch (e) {
    console.error('[chat-bot] handover line not sent', id, e)
  }
  await handOver(id, { alertStaff: true, why: why(ended) })
  return 'handed_over'
}
