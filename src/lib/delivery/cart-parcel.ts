// The package of a cart sent to a quote endpoint as `items: [{ productId, quantity }]`.
// Server only (reads product sizes); the arithmetic is aggregatePackage in parcel.ts.

import { prisma } from '@/lib/prisma'
import { aggregatePackage, type PackageSize } from './parcel'

interface CartLine { productId: string; quantity: number }

function cartLines(items: unknown): CartLine[] {
  if (!Array.isArray(items)) return []
  const out: CartLine[] = []
  for (const it of items) {
    const productId = (it as { productId?: unknown })?.productId
    const quantity  = Number((it as { quantity?: unknown })?.quantity)
    if (typeof productId === 'string' && productId && Number.isFinite(quantity) && quantity > 0) {
      out.push({ productId, quantity: Math.max(1, Math.floor(quantity)) })
    }
  }
  return out.slice(0, 200)
}

/** Null when the request has no usable cart. Sides a product does not state come back 0. */
export async function cartPackage(items: unknown): Promise<{ pkg: PackageSize; quantity: number } | null> {
  const lines = cartLines(items)
  if (lines.length === 0) return null
  // A blocked product cannot be ordered, so its size never shapes a quote.
  const products = await prisma.product.findMany({
    where:  { id: { in: [...new Set(lines.map(l => l.productId))] }, blockedAt: null, reviewState: null },
    select: { id: true, weight: true, length: true, width: true, height: true },
  })
  const byId = new Map(products.map(p => [p.id, p]))
  const pkg = aggregatePackage(lines.map(l => {
    const p = byId.get(l.productId)
    return { quantity: l.quantity, weight: p?.weight, length: p?.length, width: p?.width, height: p?.height }
  }))
  return { pkg, quantity: lines.reduce((n, l) => n + l.quantity, 0) }
}
