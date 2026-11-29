import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { getShopScope, platformProductWhere } from '@/lib/catalog/scope'

// "Delete all products" deletes the platform's own products (those of its shops and those
// with no shop) and the rows that hang off them. Sellers' catalogs are not touched: they are
// copies of the sellers' Daraz shops and are not the platform's to delete.
export async function DELETE() {
  const auth = await requireRole('ADMIN')
  if ('error' in auth) return auth.error
  try {
    const own = platformProductWhere(await getShopScope())
    const ids = (await prisma.product.findMany({ where: { AND: own }, select: { id: true } })).map(p => p.id)
    const ofOwn = { productId: { in: ids } }
    // Delete in FK dependency order. Review and WishlistItem must go before Product
    // because Review.productId is RESTRICT and WishlistItem has a productId column
    // (no FK but still cleaned to avoid orphans).
    const result = await prisma.$transaction([
      prisma.review.deleteMany({ where: ofOwn }),
      prisma.wishlistItem.deleteMany({ where: ofOwn }),
      prisma.inventoryLog.deleteMany({ where: ofOwn }),
      prisma.productVariant.deleteMany({ where: ofOwn }),
      prisma.productOption.deleteMany({ where: ofOwn }),
      prisma.product.deleteMany({ where: { id: { in: ids }, AND: own } }),
    ])
    return Response.json({
      success: true,
      deleted: result[5].count,
      note: "Sellers' catalogs were not touched.",
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg }, { status: 500 })
  }
}
