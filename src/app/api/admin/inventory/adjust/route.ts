import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/catalog/scope'
import { isPlatformProduct, SELLER_PRODUCT_READ_ONLY } from '@/lib/catalog/shop-state'
import { planAdjustment } from '@/lib/inventory-adjust'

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
  // Checked once on the read above for a quick answer, then again inside the transaction on the
  // locked row: stock is only ever moved by an increment from the locked value, never overwritten
  // with a figure read earlier, so a sale at the same moment is never undone.
  const early = planAdjustment(type, quantity, product.stock)
  if (!early.ok) return Response.json({ error: early.error }, { status: 400 })

  const done = await prisma.$transaction(async tx => {
    const [row] = await tx.$queryRaw<{ stock: number }[]>`SELECT stock FROM products WHERE id = ${productId} FOR UPDATE`
    if (!row) return { error: 'Product not found', status: 404 }
    const plan = planAdjustment(type, quantity, row.stock)
    if (!plan.ok) return { error: plan.error, status: 400 }
    const updated = await tx.product.update({
      where: { id: productId },
      data: { stock: { increment: plan.newStock - row.stock } },
      select: { stock: true },
    })
    // The log keeps the asked change, as it always has (a DAMAGE larger than the stock logs the whole amount).
    await tx.inventoryLog.create({ data: { productId, type, quantity: plan.delta, stockAfter: updated.stock, note: note || null } })
    return { stock: updated.stock }
  })
  if ('error' in done) return Response.json({ error: done.error }, { status: done.status })
  const newStock = done.stock

  return Response.json({ success: true, stock: newStock, product: product.name })
}
