import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/auth'
import { hasDeliveredPurchase } from '@/lib/review-eligibility'
import { PUBLIC_DETAIL_SELECT, toPublicDetail } from '@/lib/catalog/public-product'
import { callerCanOpen, getShopScope } from '@/lib/catalog/scope'
import { blockFor } from '@/lib/catalog/shop-state'

export async function GET(_: NextRequest, ctx: RouteContext<'/api/products/slug/[slug]'>) {
  const { slug } = await ctx.params
  try {
    const product = await prisma.product.findUnique({
      where: { slug },
      select: PUBLIC_DETAIL_SELECT,
    })
    if (!product) return Response.json({ error: 'Not found' }, { status: 404 })
    // One load for the whole answer: a route handler has no per-request cache.
    const scope = await getShopScope()
    // A product of a shop the public cannot see is answered like a missing one. Staff get it.
    if (!(await callerCanOpen(product, scope))) return Response.json({ error: 'Product not found' }, { status: 404 })
    const me = await getCurrentUser().catch(() => null)
    const canReview = me ? await hasDeliveredPurchase(me.sub, product.id) : false
    // This route has no staff mode: the private keys stay in the answer and are empty.
    const takingOrders = blockFor(scope, product.shopId) === null
    return Response.json(toPublicDetail(product, { takingOrders, staff: false, canReview, route: 'slug', marketplace: scope.marketplace }))
  } catch {
    return Response.json({ error: 'Failed to fetch product' }, { status: 500 })
  }
}
