import 'server-only'
import { prisma } from '@/lib/prisma'

// A customer follows a shop: one row per customer per shop. Every write is safe to repeat.
// Who follows a shop is read here for that customer alone; no route lists a shop's followers.

export async function isFollowing(userId: string, shopId: string): Promise<boolean> {
  const row = await prisma.shopFollow.findUnique({
    where: { userId_shopId: { userId, shopId } },
    select: { id: true },
  })
  return row !== null
}

/** Follows the shop. Following a shop already followed (a second press, two tabs) is success. */
export async function follow(userId: string, shopId: string): Promise<void> {
  try {
    await prisma.shopFollow.create({ data: { userId, shopId } })
  } catch (err) {
    if ((err as { code?: string } | null)?.code === 'P2002') return
    throw err
  }
}

/** Unfollows the shop. Nothing to remove is success. */
export async function unfollow(userId: string, shopId: string): Promise<void> {
  await prisma.shopFollow.deleteMany({ where: { userId, shopId } })
}

/** The shops this customer follows, the latest follow first. Not filtered by visibility: callers do that. */
export async function followedShopIds(userId: string): Promise<string[]> {
  const rows = await prisma.shopFollow.findMany({
    where: { userId },
    select: { shopId: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  return rows.map(r => r.shopId)
}
