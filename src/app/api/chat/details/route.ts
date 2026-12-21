import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { loadBotSettings } from '@/lib/chat-bot/run'
import { WEB_PLATFORM } from '@/lib/app-chat'
import { openAppChat } from '@/lib/app-chat-server'
import { WEB_LIMITS, newVisitorId, visitorCustomerId } from '@/lib/web-chat'
import { normaliseNepalMobile } from '@/lib/delivery/phone'
import { blockedFor, clientIp, recordAttempt, tooManyAttempts } from '@/lib/rate-limit'
import { chatDetails, offerPhone } from '@/lib/chat-link'
import { shownThread, whatsappOffer } from '@/lib/chat-link-server'
import { GUEST_THREAD_SELECT, guestThread, setVisitorCookie } from '@/lib/web-chat-server'

// The chat bubble's details step: name, mobile and address, before the first message.
// POST { name, phone, address } -> { ok: true, whatsapp: { code, url } | null }, or 400 { error }.
// It always opens the website chat; `whatsapp` is only an offer to carry on there.
// Signed out: opens (or updates) the WEB thread found by the visitor cookie, creating the thread and
// the cookie the first time, under the same per-address limits as /api/chat. Signed in: the APP
// thread, with the address, and the profile's mobile, or the form's when the profile has no mobile.

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE })

const TEN_MINUTES = 10 * 60_000
const HOUR = 60 * 60_000

function withNoStore(res: Response): Response {
  res.headers.set('Cache-Control', 'private, no-store')
  return res
}

/** Whether the website bubble is on (CHATBOT_WEB); off when it cannot be read. */
async function webChatOn(): Promise<boolean> {
  try {
    return (await loadBotSettings()).web
  } catch {
    return false
  }
}

export async function POST(req: Request) {
  if (!(await webChatOn())) return json({ error: 'Chat is not available right now' }, 503)

  // Every request counts, signed in too: each one may ask WhatsApp about a number.
  const ip = clientIp(req)
  const ipKey = `chat-web:ip:${ip}`
  const wait = blockedFor(ipKey, WEB_LIMITS.perIp10Min)
  if (wait) return withNoStore(tooManyAttempts(wait))
  recordAttempt(ipKey, TEN_MINUTES)

  const d = chatDetails(await req.json().catch(() => null), normaliseNepalMobile)
  if (!d.ok) return json({ error: d.error }, 400)

  try {
    const user = await getCurrentUser()
    if (user) {
      const { conv, profilePhone } = await openAppChat(user)
      const shown = await shownThread(conv)
      if (shown.id !== null && shown.linked) return json({ ok: true, whatsapp: null })
      // The profile's mobile wins when there is one (openAppChat keeps it on the thread).
      // The offer and the thread hold the same 10-digit number, the one a Verify message is checked against.
      const phone = offerPhone(profilePhone, d.phone, normaliseNepalMobile)
      await prisma.conversation.update({
        where: { id: conv.id },
        data: { customerAddress: d.address, customerPhone: phone, linkCode: null, linkCodeExpiresAt: null },
      })
      return json({ ok: true, whatsapp: await whatsappOffer(conv.id, phone, ip) })
    }

    let conv = await guestThread()
    if (conv) {
      const shown = await shownThread(conv)
      if (shown.id !== null && shown.linked) return json({ ok: true, whatsapp: null })
      // Any older code goes with the old details: it was checked against the old mobile.
      await prisma.conversation.update({
        where: { id: conv.id },
        data: {
          customerName: d.name, customerPhone: d.phone, customerAddress: d.address,
          linkCode: null, linkCodeExpiresAt: null, status: 'OPEN',
        },
      })
    } else {
      const threadKey = `chat-web:new:${ip}`
      const threadWait = blockedFor(threadKey, WEB_LIMITS.newThreadsPerIpHour)
      if (threadWait) return withNoStore(tooManyAttempts(threadWait))
      // Always a fresh id: a cookie value the server did not create is never adopted.
      const visitorId = newVisitorId(crypto.getRandomValues(new Uint8Array(16)))
      conv = await prisma.conversation.create({
        data: {
          platform: WEB_PLATFORM, customerId: visitorCustomerId(visitorId)!, customerName: d.name,
          customerPhone: d.phone, customerAddress: d.address, status: 'OPEN', lastMessageAt: new Date(),
        },
        select: GUEST_THREAD_SELECT,
      })
      recordAttempt(threadKey, HOUR)
      await setVisitorCookie(visitorId)
    }
    return json({ ok: true, whatsapp: await whatsappOffer(conv.id, d.phone, ip) })
  } catch {
    return json({ error: 'Could not start the chat' }, 500)
  }
}
