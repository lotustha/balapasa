// Server side of the signed-out visitor's website chat, shared by /api/chat and /api/chat/details:
// the visitor cookie and the WEB thread it points at. No id is ever taken from the request.
import { cookies } from 'next/headers'
import { prisma } from '@/lib/prisma'
import { WEB_PLATFORM } from '@/lib/app-chat'
import { VISITOR_COOKIE_MAX_AGE, visitorCookieName, visitorCustomerId } from '@/lib/web-chat'

export const PRODUCTION = process.env.NODE_ENV === 'production'
export const VISITOR_COOKIE_NAME = visitorCookieName(PRODUCTION)

/** The fields the chat routes read from a guest's WEB thread. */
export const GUEST_THREAD_SELECT = {
  id: true, platform: true, botState: true, customerName: true, customerPhone: true, customerAddress: true,
  botPendingAt: true, linkedToId: true, linkCode: true, linkCodeExpiresAt: true,
} as const

/** The signed-out visitor's thread, found by the cookie alone. */
export async function guestThread() {
  const customerId = visitorCustomerId((await cookies()).get(VISITOR_COOKIE_NAME)?.value)
  if (!customerId) return null
  return prisma.conversation.findUnique({
    where: { platform_customerId: { platform: WEB_PLATFORM, customerId } },
    select: GUEST_THREAD_SELECT,
  })
}

/** Gives this browser the visitor cookie for a new thread. */
export async function setVisitorCookie(visitorId: string): Promise<void> {
  ;(await cookies()).set(VISITOR_COOKIE_NAME, visitorId, {
    httpOnly: true, sameSite: 'lax', secure: PRODUCTION, path: '/', maxAge: VISITOR_COOKIE_MAX_AGE,
  })
}
