import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { deliver } from '@/lib/chat-bot/senders'
import { handOver, giveBack } from '@/lib/chat-bot/handover'
import { botOnFor } from '@/lib/chat-bot/availability'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_: NextRequest, { params }: Ctx) {
  const auth = await requireRole('STAFF')
  if ('error' in auth) return auth.error

  const { id } = await params
  try {
    const conv = await prisma.conversation.findUnique({
      where: { id },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    })
    if (!conv) return Response.json({ error: 'Not found' }, { status: 404 })
    // Staff opened it, so whatever was waiting is seen.
    if (conv.staffUnread) {
      await prisma.conversation.update({ where: { id }, data: { staffUnread: 0 } }).catch(() => {})
    }
    // botOn (added): whether the bot can answer this chat now.
    const botOn = (await botOnFor())(conv.platform)
    return Response.json({ conversation: { ...conv, staffUnread: 0, botOn } })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const auth = await requireRole('STAFF')
  if ('error' in auth) return auth.error

  const { id } = await params
  try {
    const { text, mediaUrl, mediaType } = await req.json() as {
      text?: string
      mediaUrl?: string
      mediaType?: 'image' | 'video'
    }
    const trimmed = text?.trim() ?? ''
    // Allow media-only OR text-only messages, but not an empty one.
    if (!trimmed && !mediaUrl) return Response.json({ error: 'text or media required' }, { status: 400 })

    const conv = await prisma.conversation.findUnique({ where: { id } })
    if (!conv) return Response.json({ error: 'Not found' }, { status: 404 })

    // A person is answering, so the bot steps back first: nothing can slip in between send and write.
    await prisma.conversation.update({
      where: { id },
      data: { botState: 'HUMAN', humanSince: new Date(), botPendingAt: null, staffUnread: 0 },
    })
    const message = await deliver(conv, { sender: 'STAFF', text: trimmed, mediaUrl, mediaType })

    return Response.json({ message })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const auth = await requireRole('STAFF')
  if ('error' in auth) return auth.error

  const { id } = await params
  try {
    const { status, botState } = await req.json() as { status?: string; botState?: string }
    if (botState !== undefined && botState !== 'BOT' && botState !== 'HUMAN') {
      return Response.json({ error: 'botState must be BOT or HUMAN' }, { status: 400 })
    }
    if (botState === 'BOT') await giveBack(id)
    else if (botState === 'HUMAN') await handOver(id, { alertStaff: false, why: 'staff' })
    const conv = await prisma.conversation.update({ where: { id }, data: status ? { status } : {} })
    return Response.json({ conversation: conv })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}
