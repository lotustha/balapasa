import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/catalog/scope'
import { isPlatformProduct, SELLER_PRODUCT_NOT_SOLD_HERE } from '@/lib/catalog/shop-state'
import { TILL_BLOCKED } from '@/lib/catalog/blacklist'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'

interface POSItem { id: string; name: string; price: number; quantity: number; image?: string }

export async function POST(req: NextRequest) {
  try {
    const body = await req.json() as {
      items: POSItem[]
      subtotal: number; total: number; deliveryCharge?: number
      paymentMethod: string  // COD | ESEWA | KHALTI | CASH
      customerName?: string; customerPhone?: string
      discount?: number; notes?: string
    }
    const { items, subtotal, total, paymentMethod, customerName, customerPhone, discount, notes } = body

    if (!items?.length) return Response.json({ error: 'No items' }, { status: 400 })

    // The till sells the platform's own stock. A line naming a seller's product is refused
    // before anything is written. (An id that matches no product is left to today's handling.)
    const scope = await getShopScope()
    const owners = await prisma.product.findMany({
      where: { id: { in: items.map(i => i.id).filter((id): id is string => typeof id === 'string') } },
      select: { shopId: true, blockedAt: true },
    })
    if (owners.some(o => !isPlatformProduct(scope, o.shopId))) {
      return Response.json({ error: SELLER_PRODUCT_NOT_SOLD_HERE }, { status: 400 })
    }
    // A product the admin has blacklisted is not sold at the till either (a product check, not a shop check).
    if (owners.some(o => o.blockedAt)) {
      return Response.json({ error: TILL_BLOCKED }, { status: 409 })
    }

    // A till sale is a house order, and stays one.
    const order = await prisma.order.create({
      data: {
        ...HOUSE_ORDER,
        source: 'POS',
        name:    customerName  ?? 'Walk-in Customer',
        phone:   customerPhone ?? '0000000000',
        address: 'In-store',
        city:    'Kathmandu',
        email:   null,
        subtotal, total,
        deliveryCharge: 0,
        paymentMethod:  (paymentMethod === 'CASH' ? 'COD' : paymentMethod) as 'COD',
        paymentStatus:  ['COD', 'CASH', 'ESEWA', 'KHALTI'].includes(paymentMethod) ? 'PAID' : 'UNPAID',
        status: 'DELIVERED',
        couponDiscount: discount ?? null,
        notes: notes ?? null,
        items: {
          create: items.map(i => ({
            productId: i.id, name: i.name,
            price: i.price, quantity: i.quantity, image: i.image ?? null,
          })),
        },
      },
    })

    // Deduct stock
    for (const item of items) {
      const p = await prisma.product.findUnique({ where: { id: item.id }, select: { stock: true, trackInventory: true } })
      if (!p?.trackInventory) continue
      const newStock = Math.max(0, p.stock - item.quantity)
      await prisma.product.update({ where: { id: item.id }, data: { stock: newStock } })
      await prisma.inventoryLog.create({
        data: { productId: item.id, type: 'SALE', quantity: -item.quantity, stockAfter: newStock, referenceId: order.id, note: 'POS sale' },
      })
    }

    return Response.json({ orderId: order.id }, { status: 201 })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}
