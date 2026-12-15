import { cookies } from 'next/headers'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { findByClientId, recordIncoming } from '@/lib/chat-bot/incoming'
import { loadBotSettings } from '@/lib/chat-bot/run'
import { CHAT_PLATFORM, WEB_PLATFORM, botTyping, chatAfter, chatClientId, chatMediaUrl, chatMessageJson, chatText } from '@/lib/app-chat'
import { openAppChat, sentLastMinute, threadMessages } from '@/lib/app-chat-server'
import { WEBSITE_VISITOR_NAME } from '@/lib/chat-bot/admin-view'
import { VISITOR_COOKIE_MAX_AGE, visitorCookieName, WEB_LIMITS, guestPhone, newVisitorId, visitorCustomerId } from '@/lib/web-chat'
import { normaliseNepalMobile } from '@/lib/delivery/phone'
import { blockedFor, clientIp, recordAttempt, tooManyAttempts } from '@/lib/rate-limit'

// The website's chat bubble. Signed in: the same APP thread as /api/account/chat, so the app and
// the website share one conversation. Signed out: a WEB thread whose only key is the httpOnly
// visitor cookie; no conversation, visitor or customer id is ever taken from the request.

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE })

const PRODUCTION = process.env.NODE_ENV === 'production'
const COOKIE = visitorCookieName(PRODUCTION)
const TEN_MINUTES = 10 * 60_000
const HOUR = 60 * 60_000

/** Whether the website bubble is on (CHATBOT_WEB), for everyone; off when it cannot be read. */
async function webChatOn(): Promise<boolean> {
  try {
    return (await loadBotSettings()).web
  } catch {
    return false
  }
}

/** The signed-out visitor's thread, found by the cookie alone. */
async function guestThread() {
  const customerId = visitorCustomerId((await cookies()).get(COOKIE)?.value)
  if (!customerId) return null
  return prisma.conversation.findUnique({
    where: { platform_customerId: { platform: WEB_PLATFORM, customerId } },
    select: { id: true, platform: true, botState: true, customerPhone: true, botPendingAt: true },
  })
}

// GET [?after=<ISO time>]: { enabled, signedIn, needsPhone, messages, botTyping }. Never creates a thread or a cookie.
export async function GET(req: Request) {
  try {
    const user = await getCurrentUser()
    const signedIn = !!user
    if (!(await webChatOn())) return json({ enabled: false, signedIn, needsPhone: false, messages: [] })
    const after = chatAfter(new URL(req.url).searchParams.get('after'))
    if (user) {
      const conv = await prisma.conversation.findUnique({
        where: { platform_customerId: { platform: CHAT_PLATFORM, customerId: user.sub } },
        select: { id: true, botState: true, botPendingAt: true },
      })
      return json({
        enabled: true, signedIn, needsPhone: false,
        messages: conv ? await threadMessages(conv.id, after) : [],
        botTyping: conv ? botTyping(conv, new Date()) : false,
      })
    }
    const conv = await guestThread()
    if (!conv) return json({ enabled: true, signedIn, needsPhone: true, messages: [] })
    return json({ enabled: true, signedIn, needsPhone: false, messages: await threadMessages(conv.id, after), botTyping: botTyping(conv, new Date()) })
  } catch {
    return json({ error: 'Could not read your messages' }, 500)
  }
}

// POST { text, phone?, mediaUrl?, clientId? }: sends a message. A signed-out visitor's first message
// must carry a mobile number, which is kept on the thread from then on; photos need signing in.
// `clientId` is the bubble's own id for the message, the same on each retry: when the thread
// already holds a message with it, that message is answered and nothing else happens (no second
// row, no bot run, no staff alert, no rate count), so a retry never loses or doubles a message.
export async function POST(req: Request) {
  if (!(await webChatOn())) return json({ error: 'Chat is not available right now' }, 503)

  const ip = clientIp(req)
  const ipKey = `chat-web:ip:${ip}`
  const wait = blockedFor(ipKey, WEB_LIMITS.perIp10Min)
  if (wait) return withNoStore(tooManyAttempts(wait))
  recordAttempt(ipKey, TEN_MINUTES)

  const body = await req.json().catch(() => ({})) as { text?: unknown; phone?: unknown; mediaUrl?: unknown; clientId?: unknown }
  const text = chatText(body.text)
  const clientId = chatClientId(body.clientId)
  if (clientId === 'invalid') return json({ error: 'That message could not be sent' }, 400)
  const mediaUrl = chatMediaUrl(body.mediaUrl)
  const sentMedia = body.mediaUrl !== undefined && body.mediaUrl !== null

  try {
    const user = await getCurrentUser()
    if (user) {
      if (sentMedia && !mediaUrl) return json({ error: 'That attachment cannot be sent' }, 400)
      if (!text && !mediaUrl) return json({ error: 'Write a message first' }, 400)
      const { conv, name } = await openAppChat(user)
      const again = await findByClientId(conv.id, clientId)
      if (again) return json({ message: chatMessageJson(again) })
      if (await sentLastMinute(conv.id) >= WEB_LIMITS.perMinute) return json({ error: 'Slow down a little, then try again' }, 429)
      const message = await recordIncoming(conv, { text, mediaUrl, clientId }, {
        title: `Website · ${name}`,
        body: text || '📷 Photo',
        data: { type: 'chat', conversationId: conv.id, platform: conv.platform },
      })
      return json({ message: chatMessageJson(message) })
    }

    if (sentMedia) return json({ error: 'Sign in to send a photo' }, 400)
    if (!text) return json({ error: 'Write a message first' }, 400)

    let conv = await guestThread()
    if (conv) {
      const again = await findByClientId(conv.id, clientId)
      if (again) return json({ message: chatMessageJson(again) })
      if (await sentLastMinute(conv.id) >= WEB_LIMITS.perMinute) return json({ error: 'Slow down a little, then try again' }, 429)
      // The phone given when the thread was opened stays: a later `phone` is ignored.
      await prisma.conversation.update({ where: { id: conv.id }, data: { status: 'OPEN', lastMessageAt: new Date() } })
    } else {
      const phone = guestPhone(body.phone, normaliseNepalMobile)
      if (!phone) return json({ error: 'Enter your mobile number (98XXXXXXXX) to start a chat', needsPhone: true }, 400)
      const threadKey = `chat-web:new:${ip}`
      const threadWait = blockedFor(threadKey, WEB_LIMITS.newThreadsPerIpHour)
      if (threadWait) return withNoStore(tooManyAttempts(threadWait))
      // Always a fresh id: a cookie value the server did not create is never adopted.
      const visitorId = newVisitorId(crypto.getRandomValues(new Uint8Array(16)))
      conv = await prisma.conversation.create({
        data: {
          platform: WEB_PLATFORM, customerId: visitorCustomerId(visitorId)!, customerName: WEBSITE_VISITOR_NAME,
          customerPhone: phone, status: 'OPEN', lastMessageAt: new Date(),
        },
        select: { id: true, platform: true, botState: true, customerPhone: true, botPendingAt: true },
      })
      recordAttempt(threadKey, HOUR)
      ;(await cookies()).set(COOKIE, visitorId, {
        httpOnly: true, sameSite: 'lax', secure: PRODUCTION, path: '/', maxAge: VISITOR_COOKIE_MAX_AGE,
      })
    }

    // A new thread has no messages yet, so only a reopened one is counted (above, before its write).
    const message = await recordIncoming(conv, { text, mediaUrl: null, clientId }, {
      title: `Website · ${conv.customerPhone ?? 'Visitor'}`,
      body: text,
      data: { type: 'chat', conversationId: conv.id, platform: conv.platform },
    })
    return json({ message: chatMessageJson(message) })
  } catch {
    return json({ error: 'Could not send your message' }, 500)
  }
}

function withNoStore(res: Response): Response {
  res.headers.set('Cache-Control', 'private, no-store')
  return res
}

// DELETE: "Start a new chat" for a signed-out visitor on a shared computer. Only this browser
// forgets the thread: the cookie goes (under both names; a __Host- cookie is only replaced by one
// that is Secure with path /), and nothing is deleted, so staff keep the history. Signed in: nothing.
export async function DELETE() {
  try {
    if (await getCurrentUser()) return json({ ok: true })
    const jar = await cookies()
    const gone = { value: '', httpOnly: true, sameSite: 'lax' as const, path: '/', maxAge: 0 }
    jar.set({ name: visitorCookieName(true), ...gone, secure: true })
    jar.set({ name: visitorCookieName(false), ...gone, secure: PRODUCTION })
    return json({ ok: true })
  } catch {
    return json({ error: 'Could not start a new chat' }, 500)
  }
}
