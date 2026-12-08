import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/catalog/scope'
import { shopTaking } from '@/lib/catalog/shop-state'
import { PUBLIC_SHOP_PAGE_SELECT, followerCounts } from '@/lib/catalog/shops'
import { followedShopIds } from '@/lib/catalog/follows'
import { inOrderOf } from '@/lib/catalog/listing'

// The caller's followed shops that the public can see (open or closed), the latest follow
// first. A followed shop that left the storefront is not listed; its follow is kept.
export const dynamic = 'force-dynamic'

export async function GET() {
  const user = await getCurrentUser().catch(() => null)
  if (!user) return Response.json({ error: 'Not authenticated' }, { status: 401 })
  try {
    const scope = await getShopScope()
    const ids = (await followedShopIds(user.sub)).filter(id => scope.pageShopIds.includes(id))
    if (ids.length === 0) return Response.json({ shops: [], marketplace: scope.marketplace }, { headers: { 'Cache-Control': 'private, no-store' } })
    const [rows, followers] = await Promise.all([
      prisma.shop.findMany({ where: { id: { in: ids } }, select: PUBLIC_SHOP_PAGE_SELECT }),
      followerCounts(ids),
    ])
    const shops = inOrderOf(ids, rows).map(shop => {
      const taking = shopTaking(scope, shop.id)
      return {
        ...shop,
        followers: followers[shop.id] ?? 0,
        takingOrders: taking?.takingOrders === true,
        // Why it is not, and a holiday's first day back (null otherwise), for the tag on the tile.
        reason: taking?.reason ?? null,
        until: taking?.until ?? null,
      }
    })
    // `marketplace` tells the page whether store pages exist to link to.
    return Response.json({ shops, marketplace: scope.marketplace }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return Response.json({ error: 'Could not read your followed shops' }, { status: 500 })
  }
}
