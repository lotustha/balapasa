import { cookies } from 'next/headers'
import { getCurrentUser, type AuthPayload } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { findByClientId, recordIncoming } from '@/lib/chat-bot/incoming'
import { loadBotSettings } from '@/lib/chat-bot/run'
import { CHAT_PLATFORM, botTyping, chatAfter, chatClientId, chatMediaUrl, chatMessageJson, chatText } from '@/lib/app-chat'
import { openAppChat, sentLastMinute, threadMessages } from '@/lib/app-chat-server'
import { visitorCookieName, WEB_LIMITS } from '@/lib/web-chat'
import { normaliseNepalMobile } from '@/lib/delivery/phone'
import { blockedFor, clientIp, recordAttempt, tooManyAttempts } from '@/lib/rate-limit'
import { ADDRESS_MAX, bubbleState, chatDetails, offerPhone } from '@/lib/chat-link'
import { currentOffer, shownThread, threadRow, whatsappOffer } from '@/lib/chat-link-server'
import { PRODUCTION, guestThread } from '@/lib/web-chat-server'

// The website's chat bubble. Signed in: the same APP thread as /api/account/chat, so the app and
// the website share one conversation. Signed out: a WEB thread whose only key is the httpOnly
// visitor cookie; no conversation, visitor or customer id is ever taken from the request.

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE })

const TEN_MINUTES = 10 * 60_000

/** Whether the website bubble is on (CHATBOT_WEB), for everyone; off when it cannot be read. */
async function webChatOn(): Promise<boolean> {
  try {
    return (await loadBotSettings()).web
  } catch {
    return false
  }
}

/** The signed-in customer's details for the form: profile name and phone, and the default saved address. */
async function profileDetails(user: AuthPayload) {
  const [profile, saved] = await Promise.all([
    prisma.profile.findUnique({ where: { id: user.sub }, select: { name: true, phone: true } }),
    prisma.address.findFirst({ where: { userId: user.sub, isDefault: true }, select: { address: true, city: true } }),
  ])
  const line = saved?.address?.trim() ?? ''
  const city = saved?.city?.trim() ?? ''
  const address = line && city && !line.toLowerCase().includes(city.toLowerCase()) ? `${line}, ${city}` : line || city
  return {
    name: profile?.name || user.name || '',
    phone: (profile?.phone && normaliseNepalMobile(profile.phone)) || '',
    address: address.slice(0, ADDRESS_MAX),
  }
}

// GET [?after=<ISO time>]: { enabled, signedIn, needsDetails, details, linked, whatsapp, messages, botTyping }.
// Never creates a cookie. Creates a thread only for a signed-in customer whose profile is complete (startFromProfile). `needsDetails`: no thread with the details step done yet (or its
// WhatsApp link went stale), so the bubble shows the form; `details` pre-fills it when signed in.
// `linked`: the thread shown is the customer's WhatsApp thread. `whatsapp`: the still-valid offer code.
/**
 * A signed-in customer whose profile already holds a name, a mobile and a saved address skips the
 * form: the details step runs here, once (the thread then has an address, so later polls skip this),
 * the same way POST /api/chat/details would, WhatsApp offer included. False when something is missing.
 */
async function startFromProfile(user: AuthPayload, ip: string): Promise<boolean> {
  const d = chatDetails(await profileDetails(user), normaliseNepalMobile)
  if (!d.ok) return false
  const { conv, profilePhone } = await openAppChat(user)
  const phone = offerPhone(profilePhone, d.phone, normaliseNepalMobile)
  await prisma.conversation.update({
    where: { id: conv.id },
    data: { customerAddress: d.address, customerPhone: phone, linkCode: null, linkCodeExpiresAt: null },
  })
  await whatsappOffer(conv.id, phone, ip)
  return true
}

export async function GET(req: Request) {
  return read(req, true)
}

async function read(req: Request, mayStart: boolean): Promise<Response> {
  try {
    const user = await getCurrentUser()
    const signedIn = !!user
    if (!(await webChatOn())) return json({ enabled: false, signedIn, needsDetails: false, details: null, linked: false, whatsapp: null, messages: [] })
    const after = chatAfter(new URL(req.url).searchParams.get('after'))
    const now = new Date()
    const own = user
      ? await prisma.conversation.findUnique({
          where: { platform_customerId: { platform: CHAT_PLATFORM, customerId: user.sub } },
          select: { id: true, customerAddress: true, linkedToId: true, linkCode: true, linkCodeExpiresAt: true },
        })
      : await guestThread()
    const shown = own ? await shownThread(own, now) : null
    const shownId = shown && shown.id !== null ? shown.id : null
    const linked = !!shown && shown.id !== null && shown.linked
    const hasThread = !!own && !!own.customerAddress && shownId !== null
    const whatsapp = hasThread && !linked && own ? await currentOffer(own, now) : null
    const state = bubbleState({ hasThread, linkedFresh: linked, codeValid: !!whatsapp })
    const row = shownId ? await threadRow(shownId) : null
    // Complete profile: no form, the chat opens straight away (and only once per thread).
    if (user && state.needsDetails && mayStart && await startFromProfile(user, clientIp(req))) return read(req, false)
    // Read only while the form shows, not on every poll of an open chat.
    const details = user && state.needsDetails ? await profileDetails(user) : null
    return json({
      enabled: true, signedIn, needsDetails: state.needsDetails, details, linked,
      whatsapp: state.offer ? whatsapp : null,
      messages: row ? await threadMessages(row.id, after) : [],
      botTyping: row ? botTyping(row, now) : false,
    })
  } catch {
    return json({ error: 'Could not read your messages' }, 500)
  }
}

// POST { text, mediaUrl?, clientId? }: sends a message. A signed-out visitor must have done the details
// step first (POST /api/chat/details), which opens the thread; the old `phone` field is ignored.
// Photos need signing in. With a fresh WhatsApp link the message goes on the shared WhatsApp thread,
// where the bot answers and its reply goes to WhatsApp too.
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

  const body = await req.json().catch(() => ({})) as { text?: unknown; mediaUrl?: unknown; clientId?: unknown }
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
      const { conv: own, name } = await openAppChat(user)
      // A stale link falls back to the customer's own APP thread.
      const shown = await shownThread(own)
      const conv = shown.id !== null && shown.linked ? (await threadRow(shown.id)) ?? own : own
      // A linked thread was not reopened by openAppChat; when the link has ended or is paused, it is reopened here.
      if (conv === own && own.linkedToId) await prisma.conversation.update({ where: { id: own.id }, data: { status: 'OPEN' } })
      const again = await findByClientId(conv.id, clientId)
      if (again) return json({ message: chatMessageJson(again) })
      if (await sentLastMinute(conv.id) >= WEB_LIMITS.perMinute) return json({ error: 'Slow down a little, then try again' }, 429)
      const message = await recordIncoming(conv, { text, mediaUrl, clientId }, {
        title: `Website · ${name}`,
        body: text || '📷 Photo',
        data: { type: 'chat', conversationId: conv.id, platform: conv.platform },
      }, { onSite: true })
      return json({ message: chatMessageJson(message) })
    }

    if (sentMedia) return json({ error: 'Sign in to send a photo' }, 400)
    if (!text) return json({ error: 'Write a message first' }, 400)

    const own = await guestThread()
    const needDetails = () => json({ error: 'Fill in your details first', needsDetails: true }, 400)
    if (!own || !own.customerAddress) return needDetails()
    const shown = await shownThread(own)
    if (shown.id === null) return needDetails()
    const conv = shown.linked ? await threadRow(shown.id) : own
    if (!conv) return needDetails()

    const again = await findByClientId(conv.id, clientId)
    if (again) return json({ message: chatMessageJson(again) })
    if (await sentLastMinute(conv.id) >= WEB_LIMITS.perMinute) return json({ error: 'Slow down a little, then try again' }, 429)
    // The details given when the thread was opened stay: they change only through the details step.
    await prisma.conversation.update({ where: { id: conv.id }, data: { status: 'OPEN', lastMessageAt: new Date() } })

    const message = await recordIncoming(conv, { text, mediaUrl: null, clientId }, {
      title: `Website · ${own.customerName || own.customerPhone || 'Visitor'}`,
      body: text,
      data: { type: 'chat', conversationId: conv.id, platform: conv.platform },
    }, { onSite: true })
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
    // The link ends with the browser: no row keeps pointing at the WhatsApp thread unread by anyone.
    const own = await guestThread()
    if (own?.linkedToId) await prisma.conversation.updateMany({ where: { id: own.id }, data: { linkedToId: null } })
    const jar = await cookies()
    const gone = { value: '', httpOnly: true, sameSite: 'lax' as const, path: '/', maxAge: 0 }
    jar.set({ name: visitorCookieName(true), ...gone, secure: true })
    jar.set({ name: visitorCookieName(false), ...gone, secure: PRODUCTION })
    return json({ ok: true })
  } catch {
    return json({ error: 'Could not start a new chat' }, 500)
  }
}
