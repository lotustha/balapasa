// The one place a reply leaves the shop: staff and the bot both come through deliver().
import type { Conversation, Message, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { sendWhatsAppText, sendWhatsAppMedia } from '@/lib/whatsapp'
import { sendMessengerText, sendMessengerMedia } from '@/lib/messenger'
import { pushToUser } from '@/lib/push'
import { getSetting } from '@/lib/appSettings'
import { getSiteSettings } from '@/lib/site-settings'
import { waSendLinked } from '@/lib/wa-bot'
import { CHAT_PLATFORM, WEB_PLATFORM, replyPushBody, chatMeta, type MessageMeta } from '@/lib/app-chat'
import { parseBotSettings } from './settings'
import { waReplyText } from './wa-rules'

const SITE_FALLBACK = 'https://balapasa.com.np'

/** The shop's address for absolute links, as product emails use it. */
export async function siteUrl(): Promise<string> {
  try {
    const url = (await getSiteSettings()).storeUrl.trim().replace(/\/+$/, '')
    return /^https?:\/\//i.test(url) ? url : SITE_FALLBACK
  } catch {
    return SITE_FALLBACK
  }
}

/**
 * A reply to a chat on the linked WhatsApp number: one paced text message. Cards and quick replies
 * become lines of text, and media goes as a link under the text. Null when the helper did not send it.
 */
async function sendLinked(jid: string, out: Outgoing): Promise<{ id: string | null } | null> {
  const site = await siteUrl()
  let text = waReplyText(out.text, out.meta ?? null, site)
  if (out.mediaUrl) {
    const link = out.mediaUrl.startsWith('/') ? `${site}${out.mediaUrl}` : out.mediaUrl
    text = `${text}\n${link}`.trim()
  }
  const sent = await waSendLinked(jid, text)
  if (!sent.ok) {
    console.warn('[deliver] WhatsApp reply not sent', sent.status, sent.error)
    return null
  }
  return { id: sent.id }
}

export interface Outgoing {
  sender: 'STAFF' | 'BOT'
  text: string
  mediaUrl?: string | null
  mediaType?: 'image' | 'video'
  meta?: MessageMeta | null
}

/**
 * `guard` runs first, in the same transaction as the stored message: it takes the conversation row
 * lock (a conditional update) and says whether the reply may still go. False → nothing is stored, null
 * is returned. The message's createdAt is taken after the guard, so it sorts after anything committed
 * before the lock was won. Without a guard, deliver behaves as it always has and never returns null.
 */
export async function deliver(
  conv: Conversation,
  out: Outgoing,
  opts: { guard?: (tx: Prisma.TransactionClient) => Promise<boolean> } = {},
): Promise<Message | null> {
  const { text: trimmed, mediaUrl } = out
  const kind: 'image' | 'video' = out.mediaType === 'video' ? 'video' : 'image'
  let extId: string | null = null
  // A send can succeed without an id (the linked helper may not report one).
  let sentOk = false
  // App and web chats have no outside service: the reply is stored and the app/page reads the thread.
  const stored = conv.platform === CHAT_PLATFORM || conv.platform === WEB_PLATFORM

  const data = (createdAt: Date) => ({
    conversationId: conv.id,
    direction: 'OUT',
    content: trimmed,
    mediaUrl:  mediaUrl || undefined,
    mediaType: mediaUrl ? kind : undefined,
    externalId: extId ?? undefined,
    status: extId || sentOk || stored ? 'SENT' : 'FAILED',
    sender: out.sender,
    meta: (chatMeta(out.meta) as object | null) ?? undefined,
    createdAt,
  })

  let message: Message | null
  if (stored && opts.guard) {
    const guard = opts.guard
    message = await prisma.$transaction(async (tx) => {
      if (!(await guard(tx))) return null
      const m = await tx.message.create({ data: data(new Date()) })
      await tx.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: new Date() } })
      return m
    })
    if (!message) return null
  } else {
    // Platforms with an outside send cannot be made atomic with it; the guard still runs first.
    if (opts.guard && !(await opts.guard(prisma))) return null
    if (stored) {
      // Delivered by reading the thread; for APP the push only tells them it is there.
    } else if (conv.platform === 'WHATSAPP' && conv.waJid) {
      // The chat came in through the linked number, so the reply leaves through it (staff and bot alike).
      const sent = await sendLinked(conv.waJid, out)
      sentOk = sent !== null
      extId = sent?.id ?? null
    } else if (conv.platform === 'WHATSAPP' && conv.customerPhone) {
      if (mediaUrl) extId = await sendWhatsAppMedia(conv.customerPhone, kind, mediaUrl, trimmed || undefined)
      else          extId = await sendWhatsAppText(conv.customerPhone, trimmed)
    } else if (conv.platform === 'MESSENGER') {
      // Messenger sends media and text as separate messages; the media id wins
      // for the stored externalId, and the caption follows as a text bubble.
      if (mediaUrl) {
        extId = await sendMessengerMedia(conv.customerId, kind, mediaUrl)
        if (trimmed) await sendMessengerText(conv.customerId, trimmed)
      } else {
        extId = await sendMessengerText(conv.customerId, trimmed)
      }
    }
    message = await prisma.message.create({ data: data(new Date()) })
    await prisma.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: new Date() } })
  }

  if (conv.platform === CHAT_PLATFORM) {
    try {
      let title = 'Reply from Bala Pasa'
      if (out.sender === 'BOT') {
        title = parseBotSettings({}).name
        try { title = parseBotSettings({ CHATBOT_NAME: await getSetting('CHATBOT_NAME') }).name } catch {}
      }
      pushToUser(conv.customerId, {
        title,
        body: replyPushBody(trimmed),
        // The message id keeps two identical replies ("ok", "ok") from reading as one repeat.
        data: { conversationId: conv.id, messageId: message.id, screen: 'chat' },
      }).catch(() => {})
    } catch {
      // The reply is stored; a failed push must never fail the delivery.
    }
  }
  return message
}
