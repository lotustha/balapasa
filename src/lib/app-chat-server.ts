// Server side of the chat threads, shared by /api/account/chat (the app) and /api/chat (the website):
// a signed-in customer has one APP thread, whichever of the two they write from.
import type { AuthPayload } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { CHAT_PLATFORM, chatMessageJson, type ChatMessage } from '@/lib/app-chat'

/**
 * Opens (or reopens) the signed-in customer's thread, with their current name and phone.
 * `linkedToId` is the WhatsApp thread it shares once linked; `profilePhone` is the profile's phone, if any.
 */
export async function openAppChat(user: AuthPayload) {
  const profile = await prisma.profile.findUnique({ where: { id: user.sub }, select: { name: true, phone: true } })
  const name = profile?.name || user.name || user.email
  const conv = await prisma.conversation.upsert({
    where: { platform_customerId: { platform: CHAT_PLATFORM, customerId: user.sub } },
    create: { platform: CHAT_PLATFORM, customerId: user.sub, customerName: name, customerPhone: profile?.phone ?? null, status: 'OPEN', lastMessageAt: new Date() },
    update: { status: 'OPEN', lastMessageAt: new Date(), customerName: name, ...(profile?.phone ? { customerPhone: profile.phone } : {}) },
    select: { id: true, platform: true, botState: true, linkedToId: true },
  })
  return { conv, name, profilePhone: profile?.phone ?? null }
}

/** The customer's messages in a thread during the last minute. */
export function sentLastMinute(conversationId: string): Promise<number> {
  return prisma.message.count({
    where: { conversationId, direction: 'IN', createdAt: { gte: new Date(Date.now() - 60_000) } },
  })
}

/** The latest 100 messages, or only those after `after` (oldest first either way). */
export async function threadMessages(conversationId: string, after: Date | null): Promise<ChatMessage[]> {
  const rows = after
    ? await prisma.message.findMany({ where: { conversationId, createdAt: { gt: after } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 100 })
    : (await prisma.message.findMany({ where: { conversationId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100 })).reverse()
  return rows.map(chatMessageJson)
}
