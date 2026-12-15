// Who is answering a conversation: the bot or a person.
import { prisma } from '@/lib/prisma'
import { pushToStaff } from '@/lib/push'

export async function handOver(conversationId: string, opts: { alertStaff: boolean; why: string }): Promise<void> {
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { botState: 'HUMAN', humanSince: new Date(), botPendingAt: null },
  })
  if (opts.alertStaff) await alertStaff(conversationId, opts.why)
}

/** Tell staff a chat needs them. Changes nothing about who is answering. Never throws. */
export async function alertStaff(conversationId: string, why: string): Promise<void> {
  try {
    const conv = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { customerName: true, platform: true },
    })
    if (!conv) return
    await pushToStaff({
      title: `Chat needs you · ${conv.customerName ?? 'Customer'}`,
      body: why,
      data: { type: 'chat', conversationId, platform: conv.platform },
    })
  } catch {
    // The chat is already a person's; a failed push must not undo or fail that.
  }
}

export async function giveBack(conversationId: string): Promise<void> {
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { botState: 'BOT', humanSince: null },
  })
}
