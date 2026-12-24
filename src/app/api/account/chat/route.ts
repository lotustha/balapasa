import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { findByClientId, recordIncoming } from '@/lib/chat-bot/incoming'
import { CHAT_PLATFORM, botTyping, chatAfter, chatClientId, chatMediaUrl, chatMessageJson, chatText } from '@/lib/app-chat'
import { openAppChat, sentLastMinute, threadMessages } from '@/lib/app-chat-server'
import { shownThread, threadRow } from '@/lib/chat-link-server'

const noStore = { headers: { 'Cache-Control': 'private, no-store' } }
const SIGNED_OUT = () => Response.json({ error: 'Not authenticated' }, { status: 401 })

/** At most this many customer messages a minute (a stuck send loop, not a person). */
const PER_MINUTE = 20

// The signed-in customer's chat with Bala Pasa (cookie or the app's Bearer token).
// GET: the latest 100 messages, or with ?after=<ISO time> only the newer ones (the app polls),
// and botTyping: whether the bot is writing a reply right now.
// Once linked to the customer's WhatsApp thread, that shared thread is read while the link is fresh;
// a stale link falls back to the APP thread (the app has no details form).
export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user) return SIGNED_OUT()
  const after = chatAfter(new URL(req.url).searchParams.get('after'))
  try {
    const own = await prisma.conversation.findUnique({
      where: { platform_customerId: { platform: CHAT_PLATFORM, customerId: user.sub } },
      select: { id: true, linkedToId: true },
    })
    const shown = own ? await shownThread(own) : null
    const conv = own ? await threadRow(shown && shown.id !== null ? shown.id : own.id) : null
    if (!conv) return Response.json({ conversation: null, messages: [], botTyping: false }, noStore)
    return Response.json({
      conversation: { id: conv.id, status: conv.status },
      messages: await threadMessages(conv.id, after),
      // The app shows "typing" dots while this is true.
      botTyping: botTyping(conv, new Date()),
    }, noStore)
  } catch {
    return Response.json({ error: 'Could not read your messages' }, { status: 500 })
  }
}

// POST { text?, mediaUrl?, clientId? }: sends a message (a photo from /api/upload/image, a caption,
// or both). Opens the thread on first use; the bot answers it, or staff devices are told.
// `clientId` (optional, as /api/chat): a repeat of one already in the thread answers that message.
// With a fresh WhatsApp link the message goes on the shared WhatsApp thread, as /api/chat does.
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user) return SIGNED_OUT()
  const body = await req.json().catch(() => ({})) as { text?: unknown; mediaUrl?: unknown; clientId?: unknown }
  const text = chatText(body.text)
  const clientId = chatClientId(body.clientId)
  if (clientId === 'invalid') return Response.json({ error: 'That message could not be sent' }, { status: 400 })
  const mediaUrl = chatMediaUrl(body.mediaUrl)
  if (body.mediaUrl !== undefined && body.mediaUrl !== null && !mediaUrl) {
    return Response.json({ error: 'That attachment cannot be sent' }, { status: 400 })
  }
  if (!text && !mediaUrl) return Response.json({ error: 'Write a message first' }, { status: 400 })

  try {
    const { conv: own, name } = await openAppChat(user)
    const shown = await shownThread(own)
    const conv = shown.id !== null && shown.linked ? (await threadRow(shown.id)) ?? own : own
    // A linked thread was not reopened by openAppChat; when the link has ended or is paused, it is reopened here.
    if (conv === own && own.linkedToId) await prisma.conversation.update({ where: { id: own.id }, data: { status: 'OPEN' } })
    const again = await findByClientId(conv.id, clientId)
    if (again) return Response.json({ message: chatMessageJson(again) }, noStore)
    if (await sentLastMinute(conv.id) >= PER_MINUTE) return Response.json({ error: 'Slow down a little, then try again' }, { status: 429 })

    // The bot answers when it is on and the chat is its own; otherwise staff devices are told.
    const message = await recordIncoming(conv, { text, mediaUrl, clientId }, {
      title: `App · ${name}`,
      body: text || '📷 Photo',
      data: { type: 'chat', conversationId: conv.id, platform: conv.platform },
    }, { onSite: true })
    return Response.json({ message: chatMessageJson(message) }, noStore)
  } catch {
    return Response.json({ error: 'Could not send your message' }, { status: 500 })
  }
}
