import 'server-only'
import { cache } from 'react'
import { prisma } from '@/lib/prisma'
import { getShopScope, listWhere } from '@/lib/catalog/scope'

/** A category as the storefront's chrome lists it. */
export interface ChromeCategory { slug: string; name: string; count: number }

/**
 * Every category with products a shopper can list, most products first, and whether the
 * marketplace is on: the shop layout's category read (Classic's footer takes the first four; the
 * Marketplace chrome takes them all, and the Marketplace home page's category list). Read once
 * per request, whoever asks first.
 */
export const getShopCategories = cache(async (): Promise<{ categories: ChromeCategory[]; marketplace: boolean }> => {
  try {
    // Counted over the products a shopper can browse to.
    const scope = await getShopScope()
    const rows = await prisma.category.findMany({
      where:   { products: { some: { isActive: true, AND: listWhere(scope) } } },
      select:  { slug: true, name: true, _count: { select: { products: { where: { isActive: true, AND: listWhere(scope) } } } } },
    })
    const categories = rows
      .sort((a, b) => b._count.products - a._count.products)
      .map(({ slug, name, _count }) => ({ slug, name, count: _count.products }))
    return { categories, marketplace: scope.marketplace }
  } catch {
    return { categories: [], marketplace: false }
  }
})
