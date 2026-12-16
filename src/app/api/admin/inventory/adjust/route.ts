import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/catalog/scope'
import { isPlatformProduct, SELLER_PRODUCT_READ_ONLY } from '@/lib/catalog/shop-state'
import { planAdjustment, STOCK_BELOW_ZERO } from '@/lib/inventory-adjust'

export async function POST(req: NextRequest) {
  const { productId, type, quantity, note } = await req.json() as {
    productId: string
    type: 'PURCHASE' | 'ADJUSTMENT' | 'RETURN' | 'DAMAGE'
    quantity: number
    note?: string
  }

  if (!productId || !type || quantity === undefined) {
    return Response.json({ error: 'Missing required fields' }, { status: 400 })
  }

  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { stock: true, trackInventory: true, name: true, shopId: true },
  })
  if (!product) return Response.json({ error: 'Product not found' }, { status: 404 })
  // A seller's stock is whatever their Daraz shop says; it is not adjusted from here.
  if (!isPlatformProduct(await getShopScope(), product.shopId)) {
    return Response.json({ error: SELLER_PRODUCT_READ_ONLY }, { status: 409 })
  }
  if (!product.trackInventory) return Response.json({ error: 'Inventory tracking is disabled for this product' }, { status: 400 })

  // PURCHASE/RETURN add, DAMAGE removes (floored at 0); a manual ADJUSTMENT honours the sign and is
  // refused when it would take stock below 0 (src/lib/inventory-adjust.ts).
  const plan = planAdjustment(type, quantity, product.stock)
  if (!plan.ok) return Response.json({ error: plan.error }, { status: 400 })
  const { delta } = plan

  let newStock = plan.newStock
  if (type === 'ADJUSTMENT' && delta < 0) {
    // A decrease only applies while enough stock is left (a sale may have taken some since the read).
    const done = await prisma.$transaction(async tx => {
      const hit = await tx.product.updateMany({ where: { id: productId, stock: { gte: -delta } }, data: { stock: { increment: delta } } })
      if (hit.count === 0) return null
      const after = await tx.product.findUnique({ where: { id: productId }, select: { stock: true } })
      const stockAfter = after?.stock ?? 0
      await tx.inventoryLog.create({ data: { productId, type, quantity: delta, stockAfter, note: note || null } })
      return stockAfter
    })
    if (done == null) return Response.json({ error: STOCK_BELOW_ZERO }, { status: 400 })
    newStock = done
  } else {
    await prisma.$transaction([
      prisma.product.update({ where: { id: productId }, data: { stock: newStock } }),
      prisma.inventoryLog.create({
        data: { productId, type, quantity: delta, stockAfter: newStock, note: note || null },
      }),
    ])
  }

  return Response.json({ success: true, stock: newStock, product: product.name })
}
