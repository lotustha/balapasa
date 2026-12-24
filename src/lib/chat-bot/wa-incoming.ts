// A customer message from the linked WhatsApp number (forwarded by tools/wa-notifier): it lands in
// the inbox as a WHATSAPP chat, and the bot answers it when CHATBOT_WA is on. With only order
// updates on, it is stored for staff and STOP/START work, but the bot stays out.
import { after } from 'next/server'
import { prisma } from '@/lib/prisma'
import { waSendLinked } from '@/lib/wa-bot'
import { isUniqueConflict } from '@/lib/app-chat'
import { customerKey, lidRename, waChatInMode, waIncomingAction, type ChatInBody } from './wa-rules'
import { findByClientId, recordIncomingResult } from './incoming'
import { loadBotSettings, runBot } from './run'
import { linkReplyAllowed, parseVerify } from '@/lib/chat-link'
import { linkFromWhatsApp } from '@/lib/chat-link-server'
import { parseSignIn } from '@/lib/wa-signin-rules'
import { signInFromWhatsApp } from '@/lib/wa-signin-server'

/**
 * Stores the message once (the helper's message id is the client id, so a repeat is a no-op) and
 * answers `{ forwarded: true }`. With CHATBOT_WA and order updates both off nothing is stored:
 * `{ forwarded: false, reason: 'off' }`.
 *
 * The thread is keyed by the phone digits when WhatsApp gives them, the same key the Meta webhook
 * uses, so a customer from there keeps one thread; otherwise by `lid:<privacy id>`.
 */
export async function handleWaIncoming(body: ChatInBody): Promise<{ forwarded: boolean; reason?: string }> {
  const mode = waChatInMode(await loadBotSettings())
  if (mode === 'off') return { forwarded: false, reason: 'off' }

  // "Sign in BP-XXXXXX" is for the website's sign-in, never for the bot or staff, and is not stored.
  const signIn = parseSignIn(body.text)
  if (signIn) {
    await signInFromWhatsApp(body, signIn)
    return { forwarded: true }
  }

  await moveLidThread(body.phone, body.jid)
  const customerId = customerKey(body.phone, body.jid)
  const conv = await prisma.conversation.upsert({
    where: { platform_customerId: { platform: 'WHATSAPP', customerId } },
    create: {
      platform: 'WHATSAPP',
      customerId,
      customerName: body.name,
      customerPhone: body.phone,
      waJid: body.jid,
      status: 'OPEN',
    },
    update: {
      waJid: body.jid,
      status: 'OPEN',
      ...(body.name ? { customerName: body.name } : {}),
      ...(body.phone ? { customerPhone: body.phone } : {}),
    },
  })

  const clientId = `wa:${body.id}`
  if (await findByClientId(conv.id, clientId)) return { forwarded: true }

  // "Verify BP-XXXXXX" links a website or app chat to this thread. It is never a question for the bot.
  const code = parseVerify(body.text)
  if (code) {
    const { created } = await recordIncomingResult(conv, { text: body.text, mediaUrl: null, clientId }, {
      title: `WhatsApp · ${body.name || body.phone || conv.customerName || 'customer'}`,
      body: body.text,
      data: { type: 'chat', conversationId: conv.id, platform: 'WHATSAPP' },
    }, { noBot: true })
    // A repeat delivery of the same message links (or refuses) once.
    if (!created) return { forwarded: true }
    let linked: Awaited<ReturnType<typeof linkFromWhatsApp>>
    try {
      linked = await linkFromWhatsApp(conv.id, code, body.phone, { botOn: mode === 'bot' })
    } catch (e) {
      // The Verify message is stored for staff; nothing was linked.
      console.error('[chat-in] link failed', conv.id, e instanceof Error ? e.message : 'error')
      return { forwarded: true }
    }
    if (linked.answer) {
      try {
        after(() => runBot(conv.id).catch((e) => console.error('[chat-in] run after link failed', conv.id, e)))
      } catch (e) {
        // The waiting mark is set; the cron answers it.
        console.error('[chat-in] run after link not scheduled', conv.id, e)
      }
    }
    // The automatic line goes only from the bot on its own thread: never in inbox mode, never on a
    // chat staff hold, and a refusal never to a chat that sent STOP. Staff were pushed either way.
    const mayReply = linkReplyAllowed({
      mode, botState: conv.botState, optedOut: conv.waOptOutAt !== null, linked: linked.linked,
    })
    if (linked.reply && mayReply) {
      const reply = linked.reply
      try {
        after(() => sendConfirmation(conv.id, body.jid, reply).catch((e) => console.error('[chat-in] link reply failed', conv.id, e)))
      } catch (e) {
        console.error('[chat-in] link reply not scheduled', conv.id, e)
      }
    }
    return { forwarded: true }
  }

  const action = waIncomingAction(body.text, conv.waOptOutAt !== null, mode === 'bot')
  if (action.optOut === 'set') {
    // An answer already waiting (or being written) is dropped too: a run sends only while
    // botPendingAt is still the value it claimed, and the cron skips a chat with none.
    await prisma.conversation.update({ where: { id: conv.id }, data: { waOptOutAt: new Date(), botPendingAt: null } })
  } else if (action.optOut === 'clear') {
    await prisma.conversation.update({ where: { id: conv.id }, data: { waOptOutAt: null } })
  }

  const { created } = await recordIncomingResult(conv, { text: body.text, mediaUrl: null, clientId }, {
    title: `WhatsApp · ${body.name || body.phone || conv.customerName || 'customer'}`,
    body: body.text,
    data: { type: 'chat', conversationId: conv.id, platform: 'WHATSAPP' },
  }, { noBot: action.noBot || mode === 'inbox' })

  // Two deliveries of one STOP at the same moment store it once, and only that one confirms.
  if (action.reply && created) {
    const reply = action.reply
    // Paced sends take seconds; the helper is waiting on this response, so the line goes out after it.
    try {
      after(() => sendConfirmation(conv.id, body.jid, reply).catch((e) => console.error('[chat-in] confirmation failed', conv.id, e)))
    } catch (e) {
      console.error('[chat-in] confirmation not scheduled', conv.id, e)
    }
  }
  return { forwarded: true }
}

/**
 * A thread first opened by privacy id is renamed to the phone key once the phone is known. If a
 * phone thread already exists (the unique key refuses the rename), the privacy-id thread stays as
 * it is and its opt-out is carried over, so a STOP is never lost.
 */
async function moveLidThread(phone: string | null, jid: string): Promise<void> {
  const move = lidRename(phone, jid)
  if (!move) return
  try {
    await prisma.conversation.updateMany({ where: { platform: 'WHATSAPP', customerId: move.from }, data: { customerId: move.to } })
  } catch (e) {
    if (!isUniqueConflict(e)) throw e
    const lid = await prisma.conversation.findUnique({
      where: { platform_customerId: { platform: 'WHATSAPP', customerId: move.from } },
      select: { waOptOutAt: true },
    })
    if (lid?.waOptOutAt) {
      await prisma.conversation.updateMany({
        where: { platform: 'WHATSAPP', customerId: move.to, waOptOutAt: null },
        data: { waOptOutAt: lid.waOptOutAt, botPendingAt: null },
      })
    }
  }
}

/** The STOP or START line, sent from the linked number and kept in the thread for staff to see. */
async function sendConfirmation(conversationId: string, jid: string, text: string): Promise<void> {
  const sent = await waSendLinked(jid, text)
  if (!sent.ok) console.warn('[chat-in] confirmation not sent', conversationId, sent.status, sent.error)
  await prisma.message.create({
    data: {
      conversationId,
      direction: 'OUT',
      sender: 'BOT',
      content: text,
      status: sent.ok ? 'SENT' : 'FAILED',
      externalId: sent.ok ? sent.id : null,
      createdAt: new Date(),
    },
  })
}
