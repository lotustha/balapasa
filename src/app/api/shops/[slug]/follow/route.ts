import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/catalog/scope'
import { followerCount } from '@/lib/catalog/shops'
import { follow, unfollow } from '@/lib/catalog/follows'

// Follow and unfollow a shop. Both need a signed-in customer and are safe to repeat; both
// answer with the new state and the shop's follower count.
export const dynamic = 'force-dynamic'

const SIGNED_OUT = () => Response.json({ error: 'Not authenticated' }, { status: 401 })
const noStore = { headers: { 'Cache-Control': 'private, no-store' } }

/** Follow: only a shop the public can see. */
export async function POST(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params
  const user = await getCurrentUser().catch(() => null)
  if (!user) return SIGNED_OUT()
  try {
    const scope = await getShopScope()
    const shop = scope.pageShopIds.length
      ? await prisma.shop.findFirst({ where: { slug, id: { in: scope.pageShopIds } }, select: { id: true } })
      : null
    if (!shop) return Response.json({ error: 'Shop not found' }, { status: 404 })
    await follow(user.sub, shop.id)
    return Response.json({ following: true, followers: await followerCount(shop.id) }, noStore)
  } catch {
    return Response.json({ error: 'Could not follow the shop' }, { status: 500 })
  }
}

/**
 * Unfollow: any shop the caller follows, visible or not, so a shop that left the storefront
 * can still be let go. A shop the public cannot see answers like a slug that does not exist
 * (`followers: 0`), whether or not a row was removed.
 */
export async function DELETE(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params
  const user = await getCurrentUser().catch(() => null)
  if (!user) return SIGNED_OUT()
  try {
    const shop = await prisma.shop.findUnique({ where: { slug }, select: { id: true } })
    if (shop) await unfollow(user.sub, shop.id)
    const scope = await getShopScope()
    const visible = shop !== null && scope.pageShopIds.includes(shop.id)
    return Response.json({ following: false, followers: visible ? await followerCount(shop.id) : 0 }, noStore)
  } catch {
    return Response.json({ error: 'Could not unfollow the shop' }, { status: 500 })
  }
}
