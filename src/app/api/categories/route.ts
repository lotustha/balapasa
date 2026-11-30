import { prisma } from '@/lib/prisma'
import { getShopScope, listWhere } from '@/lib/catalog/scope'
import { topCategories } from '@/lib/catalog/home-market'

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const sort  = searchParams.get('sort')
  const limit = parseInt(searchParams.get('limit') ?? '100', 10)

  try {
    // Counts and pictures come only from products a shopper can browse to.
    const scope = await getShopScope()

    if (sort === 'sales') {
      // Most sold in seven days first (topCategories in src/lib/catalog/home-market.ts, shared
      // with the home page).
      return Response.json({ categories: await topCategories(scope, limit) })
    }

    const all = await prisma.category.findMany({
      include: { _count: { select: { products: { where: { isActive: true, AND: listWhere(scope) } } } } },
      orderBy: { name: 'asc' },
      take: limit,
    })
    const categories = all.filter(c => c._count.products > 0)
    return Response.json({ categories })
  } catch {
    return Response.json({ categories: [] })
  }
}
