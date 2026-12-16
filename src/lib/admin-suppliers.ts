import { prisma } from '@/lib/prisma'
import { buildSupplierBoard, type LowStockRow } from '@/lib/admin-summaries'

// Low-stock predicate is a column-to-column compare (stock <= low_stock_threshold)
// which Prisma's `where` can't express — raw SQL. The SAME predicate feeds both
// the per-supplier list and the header count so they can never disagree.
/** Every supplier (inactive too) with productCount and its low-stock products. Throws on DB failure; callers decide the fallback. */
export async function getSupplierBoard() {
  const [suppliers, lowStock] = await Promise.all([
    prisma.supplier.findMany({
      include: { _count: { select: { products: true } } },
      orderBy: { name: 'asc' },
    }),
    prisma.$queryRaw<LowStockRow[]>`
      SELECT id, name, sku, stock, low_stock_threshold AS "lowStockThreshold", supplier_id AS "supplierId"
      FROM products
      WHERE supplier_id IS NOT NULL AND is_active = true AND track_inventory = true AND stock <= low_stock_threshold
      ORDER BY stock ASC
    `,
  ])
  return buildSupplierBoard(suppliers, lowStock)
}
