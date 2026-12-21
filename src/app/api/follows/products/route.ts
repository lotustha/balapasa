import { NextRequest } from 'next/server'
import { Prisma } from '@prisma/client'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getShopScope, listWhere } from '@/lib/catalog/scope'
import { followedShopIds } from '@/lib/catalog/follows'
import { inOrderOf, rankedRow } from '@/lib/catalog/listing'
import { PUBLIC_CARD_SELECT, toCard } from '@/lib/catalog/public-product'

// "From shops you follow": up to 8 products of the caller's followed shops that are open,
// in ranked order, at most three of one shop while there are others to show. Empty for a
// signed-out visitor, with the marketplace off, and for a customer who follows nobody: the
// home row then renders nothing.
export const dynamic = 'force-dynamic'

const MAX = 8
/** The followed shops a row is drawn from: the most recently followed. */
const SHOPS_READ = 40

const empty = () => Response.json({ products: [] }, { headers: { 'Cache-Control': 'private, no-store' } })

export async function GET(req: NextRequest) {
  const asked = parseInt(req.nextUrl.searchParams.get('limit') ?? String(MAX), 10)
  const take = Number.isFinite(asked) && asked > 0 ? Math.min(asked, MAX) : MAX
  try {
    const user = await getCurrentUser().catch(() => null)
    if (!user) return empty()
    const scope = await getShopScope()
    if (!scope.marketplace) return empty()

    const open = new Set(scope.listShopIds)
    const shopIds = (await followedShopIds(user.sub)).filter(id => open.has(id)).slice(0, SHOPS_READ)
    if (shopIds.length === 0) return empty()

    // Candidates: each followed shop's own best `take`, so one large shop cannot crowd the
    // others out before the row is spread. A product with no shop is the house shop's.
    const house = scope.houseShopId
    const shopKey = house !== null && shopIds.includes(house) && scope.noShop.listable
      ? Prisma.sql`COALESCE(p.shop_id, ${house})`
      : Prisma.sql`p.shop_id`
    const candidates = await prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM (
        SELECT p.id, ROW_NUMBER() OVER (
                 PARTITION BY ${shopKey}
                 ORDER BY (NOT p.track_inventory OR p.stock > 0) DESC, p.rank_score DESC, p.created_at DESC, p.id
               ) AS place
          FROM products p
         WHERE p.is_active AND p.blocked_at IS NULL AND p.review_state IS NULL AND ${shopKey} IN (${Prisma.join(shopIds)})
      ) ranked
      WHERE place <= ${take}`

    const ids = await rankedRow(candidates.map(c => c.id), { scope, take })
    if (ids.length === 0) return empty()
    const rows = await prisma.product.findMany({
      where: { id: { in: ids }, isActive: true, AND: listWhere(scope) },
      select: PUBLIC_CARD_SELECT,
    })
    const products = inOrderOf(ids, rows).map(row => toCard(row, { marketplace: true, tracked: true, platformShopIds: scope.platformShopIds, orderableShopIds: scope.sellingShopIds }))
    return Response.json({ products }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return Response.json({ error: 'Could not read products from your followed shops' }, { status: 500 })
  }
}
