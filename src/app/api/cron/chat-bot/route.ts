import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { runBot, loadBotSettings } from '@/lib/chat-bot/run'
import { giveBack } from '@/lib/chat-bot/handover'
import { CRON_PENDING_MS, handBackDue } from '@/lib/chat-bot/rules'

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
      where: { botState: 'BOT', botPendingAt: { lt: new Date(started - CRON_PENDING_MS) } },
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
    const { idleHours } = await loadBotSettings()
    const now = new Date()
    const cutoff = new Date(now.getTime() - idleHours * 3600_000)
    const idle = await prisma.conversation.findMany({
      where: { botState: 'HUMAN', humanSince: { lte: cutoff } },
      select: { id: true, botState: true, humanSince: true, lastMessageAt: true },
    })
    for (const c of idle) {
      if (!handBackDue(c, idleHours, now)) continue
      try {
        await giveBack(c.id)
        handedBack++
      } catch (e) {
        console.error('[cron/chat-bot] hand-back failed', c.id, e)
      }
    }
  } catch (e) {
    console.error('[cron/chat-bot] idle chats not read', e)
  }

  return Response.json({ ok: true, ran, handedBack }, { headers: { 'Cache-Control': 'no-store' } })
}
