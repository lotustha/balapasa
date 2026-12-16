// Pure shaping for the admin pages that read the database directly (analytics,
// suppliers board, emails index). The pages and the matching /api/admin routes
// (used by the owner app) both go through these, so they cannot disagree.
// No imports, so node:test can load this file.

export interface AnalyticsInput {
  totalOrders: number
  monthOrders: number
  weekOrders: number
  /** order.aggregate _sum.total values: null when there is nothing to sum */
  totalRevenue: number | null
  monthRevenue: number | null
  customerCount: number
  productCount: number
  ordersByStatus: { status: string; _count: number }[]
  topProducts: { id: string; name: string; images: string[]; qty: bigint | number; rev: bigint | number }[]
  topCategories: { name: string; qty: bigint | number; rev: bigint | number }[]
  dailyRevenue: { day: string; rev: bigint | number }[]
}

export function shapeAnalytics(i: AnalyticsInput) {
  const totalRevenue = i.totalRevenue ?? 0
  return {
    totalOrders: i.totalOrders,
    monthOrders: i.monthOrders,
    weekOrders: i.weekOrders,
    totalRevenue,
    monthRevenue: i.monthRevenue ?? 0,
    avgOrder: i.totalOrders > 0 ? totalRevenue / i.totalOrders : 0,
    customerCount: i.customerCount,
    productCount: i.productCount,
    ordersByStatus: i.ordersByStatus.map(r => ({ status: r.status, _count: r._count })),
    topProducts: i.topProducts.map(p => ({ ...p, qty: Number(p.qty), rev: Number(p.rev) })),
    topCategories: i.topCategories.map(c => ({ ...c, qty: Number(c.qty), rev: Number(c.rev) })),
    dailyRevenue: i.dailyRevenue.map(r => ({ day: r.day, rev: Number(r.rev) })),
  }
}

export type AnalyticsSummary = ReturnType<typeof shapeAnalytics>

export interface LowStockRow {
  id: string; name: string; sku: string | null
  stock: number; lowStockThreshold: number; supplierId: string
}

export interface SupplierRow {
  id: string; name: string; contactName: string | null; email: string | null
  phone: string | null; address: string | null; notes: string | null; isActive: boolean
  _count: { products: number }
}

export function buildSupplierBoard(suppliers: SupplierRow[], lowStock: LowStockRow[]) {
  const lowBySupplier = new Map<string, { id: string; name: string; sku: string | null; stock: number; lowStockThreshold: number }[]>()
  for (const p of lowStock) {
    const list = lowBySupplier.get(p.supplierId) ?? []
    list.push({ id: p.id, name: p.name, sku: p.sku, stock: p.stock, lowStockThreshold: p.lowStockThreshold })
    lowBySupplier.set(p.supplierId, list)
  }
  return suppliers.map(s => ({
    id: s.id, name: s.name, contactName: s.contactName, email: s.email,
    phone: s.phone, address: s.address, notes: s.notes, isActive: s.isActive,
    productCount: s._count.products,
    lowStock: lowBySupplier.get(s.id) ?? [],
  }))
}

/** '••••' + last 4 characters, or '' when there is no key. Never returns the key. */
export function maskApiKey(key: string | null | undefined): string {
  return key ? '••••' + key.slice(-4) : ''
}

export interface EventSummaryIn {
  id: string; label: string; description: string; variantCount: number; customerFacing: boolean
}

export function enrichEvent(
  e: EventSummaryIn,
  activeId: string,
  variants: { id: string; name: string; accent: string }[],
) {
  const active = variants.find(v => v.id === activeId)
  return {
    ...e,
    activeId,
    activeName: active?.name ?? activeId,
    activeAccent: active?.accent ?? '#16A34A',
  }
}
