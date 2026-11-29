import { prisma } from '@/lib/prisma'
import { PUBLIC_SHOP_SELECT } from '@/lib/catalog/public-product'
import { getShopScope, listWhere } from '@/lib/catalog/scope'
import { blockFor } from '@/lib/catalog/shop-state'

/**
 * Returns the current Deal of the Day — the product flagged with
 * `isDealOfTheDay=true` whose sale window is currently live. If multiple
 * products are flagged (shouldn't happen — see only-one-DOTD enforcement in
 * the products PATCH/POST handlers), the highest-discount one wins.
 */
export async function GET() {
  try {
    const now = new Date()
    const scope = await getShopScope()
    const candidates = await prisma.product.findMany({
      where: {
        isActive:       true,
        isDealOfTheDay: true,
        salePrice:      { not: null },
        AND: [
          { OR: [{ salePriceExpiresAt: null }, { salePriceExpiresAt: { gt:  now } }] },
          { OR: [{ salePriceStartsAt:  null }, { salePriceStartsAt:  { lte: now } }] },
          listWhere(scope),
        ],
      },
      select: {
        id: true, name: true, slug: true, price: true, salePrice: true,
        salePriceStartsAt: true, salePriceExpiresAt: true,
        stock: true, saleInitialStock: true, maxPerCustomerOnSale: true,
        images: true, brand: true, description: true, shopId: true,
        shop: { select: PUBLIC_SHOP_SELECT },
      },
    })

    if (candidates.length === 0) return Response.json({ deal: null })

    // Highest discount wins when more than one slips through.
    const deal = candidates.reduce((best, p) => {
      const discount = (p.price - (p.salePrice ?? p.price)) / p.price
      const bestDiscount = (best.price - (best.salePrice ?? best.price)) / best.price
      return discount > bestDiscount ? p : best
    })

    // Only a live sale is picked above, so the price is sent as stored.
    // The owner's id is read for the order gate only; the answer keeps the keys it had.
    const { shopId, ...sent } = deal
    return Response.json({ deal: { ...sent, takingOrders: blockFor(scope, shopId) === null } })
  } catch {
    return Response.json({ deal: null }, { status: 500 })
  }
}
