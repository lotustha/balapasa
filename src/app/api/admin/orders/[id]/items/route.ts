import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/catalog/scope'
import { isPlatformProduct, SELLER_PRODUCT_NOT_SOLD_HERE } from '@/lib/catalog/shop-state'
import { TILL_BLOCKED } from '@/lib/catalog/blacklist'
import { settleOrderCount } from '@/lib/catalog/shop-day'
import { HOUSE_ORDER, vendorOrderRefusal } from '@/lib/vendor-orders/house'

type Ctx = { params: Promise<{ id: string }> }

async function recalcTotals(orderId: string) {
  const items = await prisma.orderItem.findMany({ where: { orderId, order: HOUSE_ORDER } })
  const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0)
  const order = await prisma.order.findUnique({ where: { id: orderId, ...HOUSE_ORDER }, select: { deliveryCharge: true } })
  const total = subtotal + (order?.deliveryCharge ?? 0)
  await prisma.order.update({ where: { id: orderId, ...HOUSE_ORDER }, data: { subtotal, total } })
  return { subtotal, total }
}

// After each change of the items, the day counts follow the shops the order now holds
// something of (settleOrderCount is best effort and never throws).

export async function POST(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params
  try {
    // A seller's order is not changed here; nor is a line of one, whichever order id is sent.
    // any-order: reads only the shop, to refuse a seller's order before anything changes
    const head = await prisma.order.findUnique({ where: { id }, select: { shopId: true } })
    const refused = vendorOrderRefusal(head)
    if (refused) return refused
    const body = await req.json()
    const { action, itemId, productId, name, price, quantity, image } = body

    if (action === 'remove') {
      await prisma.orderItem.delete({ where: { id: itemId, order: HOUSE_ORDER } })
      const totals = await recalcTotals(id)
      await settleOrderCount(id)
      return Response.json({ ok: true, ...totals })
    }

    if (action === 'update') {
      if (quantity <= 0) {
        await prisma.orderItem.delete({ where: { id: itemId, order: HOUSE_ORDER } })
      } else {
        await prisma.orderItem.update({ where: { id: itemId, order: HOUSE_ORDER }, data: { quantity } })
      }
      const totals = await recalcTotals(id)
      await settleOrderCount(id)
      return Response.json({ ok: true, ...totals })
    }

    if (action === 'add') {
      if (!productId || !name || !price || !quantity) {
        return Response.json({ error: 'productId, name, price, quantity required' }, { status: 400 })
      }
      // Staff add the platform's own products to an order, never a seller's.
      const owner = await prisma.product.findUnique({ where: { id: String(productId) }, select: { shopId: true, blockedAt: true } })
      if (owner && !isPlatformProduct(await getShopScope(), owner.shopId)) {
        return Response.json({ error: SELLER_PRODUCT_NOT_SOLD_HERE }, { status: 400 })
      }
      // A product the admin has blacklisted cannot be added (a product check, not a shop check).
      if (owner?.blockedAt) {
        return Response.json({ error: TILL_BLOCKED }, { status: 409 })
      }
      // If item for this product already exists, increment qty. Staff add the product from its own
      // shop, so a line sold from another store's offer is never the one added to.
      const existing = await prisma.orderItem.findFirst({ where: { orderId: id, productId, offerId: null, order: HOUSE_ORDER } })
      if (existing) {
        await prisma.orderItem.update({ where: { id: existing.id, order: HOUSE_ORDER }, data: { quantity: existing.quantity + quantity } })
      } else {
        // any-order: the order was refused above when it has a shop
        await prisma.orderItem.create({ data: { orderId: id, productId, name, price, quantity, image: image ?? null } })
      }
      const totals = await recalcTotals(id)
      await settleOrderCount(id)
      return Response.json({ ok: true, ...totals })
    }

    return Response.json({ error: 'Invalid action' }, { status: 400 })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}
