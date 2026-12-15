// A customer message from the linked WhatsApp number (forwarded by tools/wa-notifier): it lands in
// the inbox as a WHATSAPP chat, and the bot answers it when CHATBOT_WA is on.
import { after } from 'next/server'
import { prisma } from '@/lib/prisma'
import { waSendLinked } from '@/lib/wa-bot'
import { customerKey, waIncomingAction, type ChatInBody } from './wa-rules'
import { findByClientId, recordIncoming } from './incoming'
import { loadBotSettings } from './run'

/**
 * Stores the message once (the helper's message id is the client id, so a repeat is a no-op) and
 * answers `{ forwarded: true }`. With CHATBOT_WA off nothing is stored: `{ forwarded: false, reason: 'off' }`.
 *
 * The thread is keyed by the phone digits when WhatsApp gives them, the same key the Meta webhook
 * uses, so a customer from there keeps one thread; otherwise by `lid:<privacy id>`.
 */
export async function handleWaIncoming(body: ChatInBody): Promise<{ forwarded: boolean; reason?: string }> {
  const settings = await loadBotSettings()
  if (!settings.wa) return { forwarded: false, reason: 'off' }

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

  const action = waIncomingAction(body.text, conv.waOptOutAt !== null)
  if (action.optOut) {
    await prisma.conversation.update({
      where: { id: conv.id },
      data: { waOptOutAt: action.optOut === 'set' ? new Date() : null },
    })
  }

  await recordIncoming(conv, { text: body.text, mediaUrl: null, clientId }, {
    title: `WhatsApp · ${body.name || body.phone || conv.customerName || 'customer'}`,
    body: body.text,
    data: { type: 'chat', conversationId: conv.id, platform: 'WHATSAPP' },
  }, { noBot: action.noBot })

  if (action.reply) {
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
