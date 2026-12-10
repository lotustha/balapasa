import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { pushToStaff } from '@/lib/push'
import { CHAT_PLATFORM, chatAfter, chatMediaUrl, chatMessageJson, chatText } from '@/lib/app-chat'

const noStore = { headers: { 'Cache-Control': 'private, no-store' } }
const SIGNED_OUT = () => Response.json({ error: 'Not authenticated' }, { status: 401 })

/** At most this many customer messages a minute (a stuck send loop, not a person). */
const PER_MINUTE = 20

// The signed-in customer's chat with Bala Pasa (cookie or the app's Bearer token).
// GET: the latest 100 messages, or with ?after=<ISO time> only the newer ones (the app polls).
export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user) return SIGNED_OUT()
  const after = chatAfter(new URL(req.url).searchParams.get('after'))
  try {
    const conv = await prisma.conversation.findUnique({
      where: { platform_customerId: { platform: CHAT_PLATFORM, customerId: user.sub } },
      select: { id: true, status: true },
    })
    if (!conv) return Response.json({ conversation: null, messages: [] }, noStore)
    const rows = after
      ? await prisma.message.findMany({ where: { conversationId: conv.id, createdAt: { gt: after } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 100 })
      : (await prisma.message.findMany({ where: { conversationId: conv.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100 })).reverse()
    return Response.json({ conversation: conv, messages: rows.map(chatMessageJson) }, noStore)
  } catch {
    return Response.json({ error: 'Could not read your messages' }, { status: 500 })
  }
}

// POST { text?, mediaUrl? }: sends a message (a photo from /api/upload/image, a caption, or both).
// Opens the thread on first use and tells staff devices.
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user) return SIGNED_OUT()
  const body = await req.json().catch(() => ({})) as { text?: unknown; mediaUrl?: unknown }
  const text = chatText(body.text)
  const mediaUrl = chatMediaUrl(body.mediaUrl)
  if (body.mediaUrl !== undefined && body.mediaUrl !== null && !mediaUrl) {
    return Response.json({ error: 'That attachment cannot be sent' }, { status: 400 })
  }
  if (!text && !mediaUrl) return Response.json({ error: 'Write a message first' }, { status: 400 })

  try {
    const profile = await prisma.profile.findUnique({ where: { id: user.sub }, select: { name: true, phone: true } })
    const name = profile?.name || user.name || user.email
    const conv = await prisma.conversation.upsert({
      where: { platform_customerId: { platform: CHAT_PLATFORM, customerId: user.sub } },
      create: { platform: CHAT_PLATFORM, customerId: user.sub, customerName: name, customerPhone: profile?.phone ?? null, status: 'OPEN', lastMessageAt: new Date() },
      update: { status: 'OPEN', lastMessageAt: new Date(), customerName: name, ...(profile?.phone ? { customerPhone: profile.phone } : {}) },
      select: { id: true },
    })
    const recent = await prisma.message.count({
      where: { conversationId: conv.id, direction: 'IN', createdAt: { gte: new Date(Date.now() - 60_000) } },
    })
    if (recent >= PER_MINUTE) return Response.json({ error: 'Slow down a little, then try again' }, { status: 429 })

    const message = await prisma.message.create({
      data: { conversationId: conv.id, direction: 'IN', content: text, mediaUrl, mediaType: mediaUrl ? 'image' : null, status: 'SENT' },
    })
    pushToStaff({
      title: `App · ${name}`,
      body: text || '📷 Photo',
      data: { type: 'chat', conversationId: conv.id, platform: CHAT_PLATFORM },
    }).catch(() => {})
    return Response.json({ message: chatMessageJson(message) }, noStore)
  } catch {
    return Response.json({ error: 'Could not send your message' }, { status: 500 })
  }
}
