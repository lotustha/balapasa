import { prisma } from '@/lib/prisma'
import { normaliseEmail } from '@/lib/normalise-email'

/**
 * Records a "Send me news and offers" tick: one row per address; a repeat keeps the row and clears
 * an earlier unsubscribe. Never throws: a failure is logged and the caller (an order) goes on.
 * Returns whether a row was written.
 */
export async function subscribeToNews(email: unknown, userId: string | null, source: string): Promise<boolean> {
  const address = normaliseEmail(email)
  if (!address) return false
  try {
    await prisma.newsletterSubscriber.upsert({
      where:  { email: address },
      create: { email: address, userId, source },
      update: { unsubscribedAt: null, ...(userId ? { userId } : {}) },
    })
    return true
  } catch (e) {
    console.warn('[newsletter] subscribe failed (non-fatal):', e)
    return false
  }
}
