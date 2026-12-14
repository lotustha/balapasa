// Who is answering a conversation: the bot or a person.
import { prisma } from '@/lib/prisma'
import { pushToStaff } from '@/lib/push'

export async function handOver(conversationId: string, opts: { alertStaff: boolean; why: string }): Promise<void> {
  const conv = await prisma.conversation.update({
    where: { id: conversationId },
    data: { botState: 'HUMAN', humanSince: new Date(), botPendingAt: null },
  })
  if (opts.alertStaff) {
    await pushToStaff({
      title: `Chat needs you · ${conv.customerName ?? 'Customer'}`,
      body: opts.why,
      data: { type: 'chat', conversationId, platform: conv.platform },
    }).catch(() => {})
  }
}

export async function giveBack(conversationId: string): Promise<void> {
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { botState: 'BOT', humanSince: null },
  })
}
