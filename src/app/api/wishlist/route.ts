import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { verifyToken, AUTH_COOKIE } from '@/lib/auth'
import { PUBLIC_PRODUCT_SELECT, toPublicProduct } from '@/lib/catalog/public-product'
import { getShopScope, visibleWhere } from '@/lib/catalog/scope'
import { blockFor, shopTaking } from '@/lib/catalog/shop-state'

async function getUserId(req: NextRequest): Promise<string | null> {
  const raw = req.headers.get('authorization')?.replace('Bearer ', '')
    ?? req.cookies.get(AUTH_COOKIE)?.value
  if (!raw) return null
  const p = await verifyToken(raw).catch(() => null)
  return p?.sub ?? null
}

// GET /api/wishlist — list user's wishlist with product details
export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // WishlistItem has no Prisma relation to Product (intentional — productId column,
  // no FK), so we fetch wishlist rows then join products manually below.
  const items = await prisma.wishlistItem.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
  }).catch(() => [])

  // Fetch products for the wishlist items
  // Things already held: a product of a shop closed for the day stays on the wishlist.
  const productIds = items.map(i => i.productId)
  const scope = await getShopScope()
  const products = productIds.length > 0
    ? await prisma.product.findMany({
        where: { id: { in: productIds }, isActive: true, AND: visibleWhere(scope) },
        select: PUBLIC_PRODUCT_SELECT,
      })
    : []

  // The sale price is sent as stored: this list never checked the sale window.
  const now = new Date()
  return NextResponse.json({
    wishlist: products.map(p => {
      const out = toPublicProduct(p, { now, takingOrders: blockFor(scope, p.shopId) === null, maskEndedSale: false, marketplace: scope.marketplace })
      // A shop on holiday or closed for maintenance: why, and a holiday's first day back, for the tag.
      // No other product gains a key, so with no mode set the answer is what it always was.
      const taking = shopTaking(scope, p.shopId ?? scope.houseShopId ?? '')
      return taking && (taking.reason === 'holiday' || taking.reason === 'maintenance')
        ? { ...out, closedReason: taking.reason, until: taking.until ?? null }
        : out
    }),
    // Added only while the marketplace is on: the web wishlist then names each product's shop.
    ...(scope.marketplace ? { marketplace: true } : {}),
  })
}

// POST /api/wishlist — toggle (add if missing, remove if exists)
export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { productId } = await req.json()
  if (!productId) return NextResponse.json({ error: 'productId required' }, { status: 400 })

  const existing = await prisma.wishlistItem.findUnique({
    where: { userId_productId: { userId, productId } },
  })

  if (existing) {
    await prisma.wishlistItem.delete({ where: { id: existing.id } })
    return NextResponse.json({ wishlisted: false })
  }

  await prisma.wishlistItem.create({ data: { userId, productId } })
  return NextResponse.json({ wishlisted: true })
}

// DELETE /api/wishlist?productId=xxx — explicit remove
export async function DELETE(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const productId = req.nextUrl.searchParams.get('productId')
  if (!productId) return NextResponse.json({ error: 'productId required' }, { status: 400 })

  await prisma.wishlistItem.deleteMany({ where: { userId, productId } })
  return NextResponse.json({ removed: true })
}
