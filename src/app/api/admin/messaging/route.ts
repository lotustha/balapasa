import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { botOnFor } from '@/lib/chat-bot/availability'

export async function GET(req: NextRequest) {
  const auth = await requireRole('STAFF')
  if ('error' in auth) return auth.error

  const { searchParams } = req.nextUrl
  const platform = searchParams.get('platform') ?? undefined
  const status   = searchParams.get('status')   ?? undefined

  try {
    const [rows, on] = await Promise.all([prisma.conversation.findMany({
      where: {
        ...(platform && { platform }),
        ...(status   && { status }),
      },
      include: {
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { lastMessageAt: 'desc' },
      take: 100,
    }), botOnFor()])
    // botOn (added): whether the bot can answer this chat now; the rest of each row is unchanged.
    const conversations = rows.map(c => ({ ...c, botOn: on(c.platform) }))
    return Response.json({ conversations })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}
