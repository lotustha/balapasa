import { NextRequest } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { runBot, loadBotSettings } from '@/lib/chat-bot/run'
import { CRON_PENDING_MS, RUN_STALE_MS, handBackDue } from '@/lib/chat-bot/rules'

export const dynamic = 'force-dynamic'

/** At most this many waiting chats a call, oldest first. */
const BATCH = 10
/** No new run starts after this long: a run can take up to ~75s (twice when a message lands mid-run). */
const START_BUDGET_MS = 50_000

// GET /api/cron/chat-bot: every minute. Answers chats the bot has left waiting (the run started
// after the customer's message died or failed), then gives chats back to the bot once a person's
// turn has been idle for the CHATBOT_IDLE_HOURS setting.
// Auth as /api/cron/modes: `Authorization: Bearer <CRON_SECRET>` or `?token=<CRON_SECRET>`.
function authorize(req: NextRequest): Response | null {
  const secret = process.env.CRON_SECRET
  if (!secret) return Response.json({ error: 'CRON_SECRET not configured' }, { status: 500 })
  const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  const token = req.nextUrl.searchParams.get('token')
  if (bearer !== secret && token !== secret) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  return null
}

export async function GET(req: NextRequest) {
  const denied = authorize(req)
  if (denied) return denied
  const started = Date.now()

  let ran = 0
  try {
    const waiting = await prisma.conversation.findMany({
      where: {
        botState: 'BOT',
        botPendingAt: { lt: new Date(started - CRON_PENDING_MS) },
        // A WhatsApp chat that sent STOP gets no automatic reply.
        waOptOutAt: null,
        // Only free chats: one a live run holds is left to it, unless that run died.
        OR: [{ botRunAt: null }, { botRunAt: { lt: new Date(started - RUN_STALE_MS) } }],
      },
      orderBy: { botPendingAt: 'asc' },
      take: BATCH,
      select: { id: true },
    })
    for (const { id } of waiting) {
      if (Date.now() - started >= START_BUDGET_MS) break
      ran++
      try {
        await runBot(id)
      } catch (e) {
        console.error('[cron/chat-bot] run failed', id, e)
      }
    }
  } catch (e) {
    console.error('[cron/chat-bot] waiting chats not read', e)
  }

  let handedBack = 0
  try {
    const s = await loadBotSettings()
    // With the bot off everywhere, chats stay as staff left them.
    if (s.app || s.web || s.wa) {
      handedBack = await handBack(s.idleHours)
    }
  } catch (e) {
    console.error('[cron/chat-bot] idle chats not read', e)
  }

  return Response.json({ ok: true, ran, handedBack }, { headers: { 'Cache-Control': 'no-store' } })
}

/**
 * Gives idle chats back to the bot. `handBackDue` is the rule; the update repeats it as its
 * condition, so a staff reply or customer message landing after the read keeps the chat a person's.
 */
async function handBack(idleHours: number): Promise<number> {
  const now = new Date()
  const cutoff = new Date(now.getTime() - idleHours * 3600_000)
  const due: Prisma.ConversationWhereInput = {
    botState: 'HUMAN',
    humanSince: { lte: cutoff },
    OR: [{ lastMessageAt: null }, { lastMessageAt: { lte: cutoff } }],
  }
  const idle = await prisma.conversation.findMany({
    where: due,
    select: { id: true, botState: true, humanSince: true, lastMessageAt: true },
  })
  let handedBack = 0
  for (const c of idle) {
    if (!handBackDue(c, idleHours, now)) continue
    try {
      const r = await prisma.conversation.updateMany({ where: { id: c.id, ...due }, data: { botState: 'BOT', humanSince: null } })
      if (r.count > 0) handedBack++
    } catch (e) {
      console.error('[cron/chat-bot] hand-back failed', c.id, e)
    }
  }
  return handedBack
}
