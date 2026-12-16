import { prisma } from '@/lib/prisma'
import { getShopScope, platformProductWhere } from '@/lib/catalog/scope'

// "Products without pictures" are the platform's own: a seller's product with no picture
// is the seller's to fix on Daraz, and is neither counted nor deleted here.

export async function GET() {
  try {
    const count = await prisma.product.count({ where: { images: { isEmpty: true }, AND: platformProductWhere(await getShopScope()) } })
    return Response.json({ count })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg }, { status: 500 })
  }
}

export async function DELETE() {
  try {
    const own = platformProductWhere(await getShopScope())
    const targets = await prisma.product.findMany({
      where: { images: { isEmpty: true }, AND: own },
      select: { id: true },
    })
    const ids = targets.map(p => p.id)
    if (ids.length === 0) return Response.json({ success: true, deleted: 0 })

    // As products/bulk-delete does: child rows with RESTRICT FKs (Review, InventoryLog) and wishlist
    // orphans (no FK) go first, all in one transaction, so a product with reviews no longer fails half way.
    // The products are locked and checked again inside it: one that was given a picture since the list
    // was read keeps its reviews and is not deleted.
    const deleted = await prisma.$transaction(async tx => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM products WHERE id = ANY(${ids}) AND cardinality(images) = 0 FOR UPDATE`
      const still = locked.map(r => r.id)
      if (still.length === 0) return 0
      const where = { productId: { in: still } }
      await tx.review.deleteMany({         where })
      await tx.wishlistItem.deleteMany({   where })
      await tx.inventoryLog.deleteMany({   where })
      await tx.productVariant.deleteMany({ where })
      await tx.productOption.deleteMany({  where })
      const gone = await tx.product.deleteMany({ where: { id: { in: still }, images: { isEmpty: true }, AND: own } })
      return gone.count
    }, { timeout: 30_000 })

    return Response.json({ success: true, deleted })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg }, { status: 500 })
  }
}
