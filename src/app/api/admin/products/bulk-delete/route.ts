import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getShopScope, platformProductWhere } from '@/lib/catalog/scope'

export async function POST(req: NextRequest) {
  try {
    const { ids } = await req.json()
    if (!Array.isArray(ids) || ids.length === 0) {
      return Response.json({ error: 'No product ids provided' }, { status: 400 })
    }
    // Only the platform's own products are deleted here. Ids of a seller's product (or of
    // nothing) are skipped and reported.
    const asked = [...new Set(ids.filter((x: unknown): x is string => typeof x === 'string'))]
    const scope = await getShopScope()
    const own = await prisma.product.findMany({
      where: { id: { in: asked }, AND: platformProductWhere(scope) },
      select: { id: true },
    })
    const ownIds = own.map(p => p.id)
    const skipped = asked.filter(id => !ownIds.includes(id))
    if (ownIds.length === 0) return Response.json({ success: true, deleted: 0, skipped })
    const where = { productId: { in: ownIds } }
    // Cascade child rows that have RESTRICT FKs (Review, InventoryLog) and
    // wishlist orphans (no FK) before deleting the products themselves.
    await prisma.$transaction([
      prisma.review.deleteMany({         where }),
      prisma.wishlistItem.deleteMany({   where }),
      prisma.inventoryLog.deleteMany({   where }),
      prisma.productVariant.deleteMany({ where }),
      prisma.productOption.deleteMany({  where }),
      prisma.product.deleteMany({ where: { id: { in: ownIds }, AND: platformProductWhere(scope) } }),
    ])
    return Response.json({ success: true, deleted: ownIds.length, skipped })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg }, { status: 500 })
  }
}
