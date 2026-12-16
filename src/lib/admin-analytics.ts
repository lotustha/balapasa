import { prisma } from '@/lib/prisma'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'
import { shapeAnalytics, type AnalyticsSummary } from '@/lib/admin-summaries'

/** Order and revenue numbers for the analytics page and /api/admin/analytics/summary. House (platform) orders only. null when the queries fail. */
export async function getAnalyticsSummary(): Promise<AnalyticsSummary | null> {
  try {
    const now      = new Date()
    const day30ago = new Date(now.getTime() - 30 * 86400000)
    const day7ago  = new Date(now.getTime() -  7 * 86400000)

    const [
      totalOrders, monthOrders, weekOrders,
      totalRevenue, monthRevenue,
      customerCount, productCount,
      ordersByStatus,
      topProducts,
      topCategories,
      dailyRevenue,
    ] = await Promise.all([
      prisma.order.count({ where: HOUSE_ORDER }),
      prisma.order.count({ where: { ...HOUSE_ORDER, createdAt: { gte: day30ago } } }),
      prisma.order.count({ where: { ...HOUSE_ORDER, createdAt: { gte: day7ago } } }),
      prisma.order.aggregate({ _sum: { total: true }, where: { ...HOUSE_ORDER, paymentStatus: 'PAID' } }),
      prisma.order.aggregate({ _sum: { total: true }, where: { ...HOUSE_ORDER, paymentStatus: 'PAID', createdAt: { gte: day30ago } } }),
      prisma.profile.count({ where: { role: 'CUSTOMER' } }),
      prisma.product.count({ where: { isActive: true } }),
      prisma.order.groupBy({ by: ['status'], where: HOUSE_ORDER, _count: true }),
      prisma.$queryRaw<{ id: string; name: string; images: string[]; qty: bigint; rev: number }[]>`
        SELECT p.id, p.name, p.images, SUM(oi.quantity) as qty, SUM(oi.quantity*oi.price) as rev
        FROM products p JOIN order_items oi ON oi.product_id = p.id
        JOIN orders o ON o.id = oi.order_id
        WHERE o.shop_id IS NULL
        GROUP BY p.id, p.name, p.images ORDER BY qty DESC LIMIT 5
      `,
      prisma.$queryRaw<{ name: string; qty: bigint; rev: number }[]>`
        SELECT c.name, SUM(oi.quantity) as qty, SUM(oi.quantity*oi.price) as rev
        FROM categories c JOIN products p ON p.category_id = c.id JOIN order_items oi ON oi.product_id = p.id
        JOIN orders o ON o.id = oi.order_id
        WHERE o.shop_id IS NULL
        GROUP BY c.name ORDER BY rev DESC LIMIT 5
      `,
      prisma.$queryRaw<{ day: string; rev: number }[]>`
        SELECT TO_CHAR(created_at, 'Mon DD') as day,
               COALESCE(SUM(total), 0) as rev
        FROM orders
        WHERE payment_status = 'PAID' AND created_at >= ${day30ago} AND shop_id IS NULL
        GROUP BY TO_CHAR(created_at, 'Mon DD'), DATE_TRUNC('day', created_at)
        ORDER BY DATE_TRUNC('day', created_at)
        LIMIT 30
      `,
    ])

    return shapeAnalytics({
      totalOrders, monthOrders, weekOrders,
      totalRevenue: totalRevenue._sum.total, monthRevenue: monthRevenue._sum.total,
      customerCount, productCount, ordersByStatus,
      topProducts, topCategories, dailyRevenue,
    })
  } catch (e) {
    console.error('[analytics] query failed:', e)
    return null
  }
}
