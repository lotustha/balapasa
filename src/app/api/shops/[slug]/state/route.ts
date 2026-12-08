import { after } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { settleModeBoundaries } from '@/lib/modes-settle'
import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/catalog/scope'
import { shopTaking } from '@/lib/catalog/shop-state'
import { followerCount } from '@/lib/catalog/shops'
import { isFollowing } from '@/lib/catalog/follows'
import { sellsFor } from '@/lib/vendor-orders/shop-sells'

// The one small uncached read a product page or a store page makes about its shop: is it
// taking orders (and if not, why), how many follow it, and does this viewer. Everything
// per person and per hour comes from here, so the pages themselves stay shared cached HTML.
export const dynamic = 'force-dynamic'

const NOT_FOUND = () => Response.json({ error: 'Shop not found' }, { status: 404 })

export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  // Cached pages catch up at a mode's start or end; after the response, never in its way.
  after(() => settleModeBoundaries(new Date()))
  const { slug } = await ctx.params
  try {
    const scope = await getShopScope()
    if (scope.pageShopIds.length === 0) return NOT_FOUND()
    const shop = await prisma.shop.findFirst({ where: { slug, id: { in: scope.pageShopIds } }, select: { id: true } })
    const taking = shop ? shopTaking(scope, shop.id) : null
    if (!shop || !taking) return NOT_FOUND()

    const user = await getCurrentUser().catch(() => null)
    const [followers, following, sells] = await Promise.all([
      followerCount(shop.id),
      user ? isFollowing(user.sub, shop.id) : Promise.resolve(null),
      sellsFor(scope, shop.id),
    ])
    return Response.json(
      {
        takingOrders: taking.takingOrders, reason: taking.reason,
        // Only a shop on holiday or in maintenance carries these; every other answer is what it was.
        ...(taking.until !== undefined ? { until: taking.until, held: taking.held === true } : {}),
        ...(taking.beforeHoliday ? { beforeHoliday: true } : {}),
        followers, following, ...(sells ? { sells } : {}),
      },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch {
    return Response.json({ error: 'Could not read the shop' }, { status: 500 })
  }
}
