// The one place a reply leaves the shop: staff and the bot both come through deliver().
import type { Conversation, Message } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { sendWhatsAppText, sendWhatsAppMedia } from '@/lib/whatsapp'
import { sendMessengerText, sendMessengerMedia } from '@/lib/messenger'
import { pushToUser } from '@/lib/push'
import { getSetting } from '@/lib/appSettings'
import { CHAT_PLATFORM, WEB_PLATFORM, replyPushBody, chatMeta, type MessageMeta } from '@/lib/app-chat'
import { parseBotSettings } from './settings'

export interface Outgoing {
  sender: 'STAFF' | 'BOT'
  text: string
  mediaUrl?: string | null
  mediaType?: 'image' | 'video'
  meta?: MessageMeta | null
}

export async function deliver(conv: Conversation, out: Outgoing): Promise<Message> {
  const { text: trimmed, mediaUrl } = out
  const kind: 'image' | 'video' = out.mediaType === 'video' ? 'video' : 'image'
  let extId: string | null = null
  // App and web chats have no outside service: the reply is stored and the app/page reads the thread.
  const stored = conv.platform === CHAT_PLATFORM || conv.platform === WEB_PLATFORM

  if (stored) {
    // Delivered by reading the thread; for APP the push only tells them it is there.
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

  const message = await prisma.message.create({
    data: {
      conversationId: conv.id,
      direction: 'OUT',
      content: trimmed,
      mediaUrl:  mediaUrl || undefined,
      mediaType: mediaUrl ? kind : undefined,
      externalId: extId ?? undefined,
      status: extId || stored ? 'SENT' : 'FAILED',
      sender: out.sender,
      meta: (chatMeta(out.meta) as object | null) ?? undefined,
    },
  })
  await prisma.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: new Date() } })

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
