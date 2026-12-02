import { prisma } from '@/lib/prisma'
import type { ShopScope } from '@/lib/catalog/shop-state'
import { getSellingSettings } from '@/lib/vendor-orders/settings'
import { parseTerms, deliversLine } from '@/lib/vendor-orders/delivery-terms'
import { returnsLine } from '@/lib/vendor-orders/split'

/**
 * Piece 4: for a shop that sells on the website while checkout is live, the "Sold by" box's two
 * sentences, from the same constants as the checkout and the mails. Absent otherwise, so every
 * other answer is as it was. Read here, uncached, so a switch or a shop's start shows at once.
 */
export async function sellsFor(scope: Pick<ShopScope, 'checkout' | 'sellingShopIds'>, shopId: string) {
  if (!scope.checkout || !scope.sellingShopIds.includes(shopId)) return null
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: { name: true, pickupDistrict: true, deliveryLocal: true, deliveryElsewhere: true, freeDeliveryOver: true, deliversTo: true, deliveryExcluded: true },
  })
  if (!shop) return null
  const { deliveryMaxRs } = await getSellingSettings()
  const parsed = parseTerms({
    deliveryLocal: shop.deliveryLocal, deliveryElsewhere: shop.deliveryElsewhere, freeDeliveryOver: shop.freeDeliveryOver,
    deliversTo: shop.deliversTo, excluded: shop.deliveryExcluded,
  }, deliveryMaxRs)
  if (!('terms' in parsed) || !shop.pickupDistrict) return { returnsLine: returnsLine(shop.name), deliversLine: '' }
  return { returnsLine: returnsLine(shop.name), deliversLine: deliversLine(parsed.terms, shop.pickupDistrict) }
}
