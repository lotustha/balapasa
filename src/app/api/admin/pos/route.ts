import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/catalog/scope'
import { isPlatformProduct, SELLER_PRODUCT_NOT_SOLD_HERE } from '@/lib/catalog/shop-state'
import { TILL_BLOCKED } from '@/lib/catalog/blacklist'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'
import { effectiveUnitPrice } from '@/lib/sale-status'
import { paisaToRupees, priceTill, type TillLineIn } from '@/lib/pos-till'

interface POSItem extends TillLineIn { image?: string }

/** A line's stock ran out between the check and the sale; the whole sale is rolled back. */
class StockGone extends Error {}

// The till charges what the storefront charges. Product ids and quantities come from the client; each
// line's price is the product's effective price now (the sale price only while the sale is live and below
// the price, src/lib/sale-status.ts), and the subtotal and total are worked out here in paisa
// (src/lib/pos-till.ts). Prices, a subtotal or a total the client sent that differ are refused with 409
// and nothing is recorded, so staff never charge an amount other than the one they saw.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json() as {
      items: POSItem[]
      subtotal?: number; total?: number; deliveryCharge?: number
      paymentMethod: string  // COD | ESEWA | KHALTI | CASH
      customerName?: string; customerPhone?: string
      discount?: number; notes?: string
    }
    const { items, paymentMethod, customerName, customerPhone, notes } = body

    if (!Array.isArray(items) || !items.length) return Response.json({ error: 'No items' }, { status: 400 })

    // The till sells the platform's own stock. A line naming a seller's product is refused
    // before anything is written.
    const scope = await getShopScope()
    const rows = await prisma.product.findMany({
      where: { id: { in: items.map(i => i?.id).filter((id): id is string => typeof id === 'string') } },
      select: {
        id: true, name: true, images: true, shopId: true, blockedAt: true, isActive: true,
        price: true, salePrice: true, salePriceStartsAt: true, salePriceExpiresAt: true,
        stock: true, trackInventory: true,
      },
    })
    if (rows.some(o => !isPlatformProduct(scope, o.shopId))) {
      return Response.json({ error: SELLER_PRODUCT_NOT_SOLD_HERE }, { status: 400 })
    }
    // A product the admin has blacklisted is not sold at the till either (a product check, not a shop check).
    if (rows.some(o => o.blockedAt)) {
      return Response.json({ error: TILL_BLOCKED }, { status: 409 })
    }

    const now = new Date()
    const till = priceTill({
      items,
      products: rows.map(p => ({
        id: p.id, name: p.name, isActive: p.isActive, trackInventory: p.trackInventory, stock: p.stock,
        unitPaisa: Math.round(effectiveUnitPrice(p, now) * 100),
      })),
      discount: body.discount, subtotal: body.subtotal, total: body.total,
    })
    // "Prices changed" carries the server's unit prices ({ productId, unitPrice }) so the caller can re-price.
    if (!till.ok) return Response.json(till.lines ? { error: till.error, lines: till.lines } : { error: till.error }, { status: till.status })

    const byId = new Map(rows.map(p => [p.id, p]))
    const imageOf = (i: POSItem, id: string) =>
      (typeof i.image === 'string' && i.image ? i.image : byId.get(id)?.images[0]) ?? null
    const subtotal = paisaToRupees(till.subtotalPaisa)
    const total = paisaToRupees(till.totalPaisa)
    const discount = paisaToRupees(till.discountPaisa)

    // The order, the stock it takes and the stock log are written together or not at all.
    const order = await prisma.$transaction(async tx => {
      // A till sale is a house order, and stays one.
      const created = await tx.order.create({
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
          couponDiscount: till.discountPaisa > 0 ? discount : null,
          notes: notes ?? null,
          items: {
            create: till.lines.map((l, n) => ({
              productId: l.id, name: l.name,
              price: paisaToRupees(l.unitPaisa), quantity: l.quantity, image: imageOf(items[n], l.id),
            })),
          },
        },
      })

      // Deduct stock. The decrement only matches while enough is left, so two sales at once cannot oversell.
      // Rows are taken in product id order, so two sales of the same products lock them in the same order
      // and cannot deadlock each other.
      const byProduct = [...till.lines].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      for (const l of byProduct) {
        const p = byId.get(l.id)!
        if (!p.trackInventory) continue
        const hit = await tx.product.updateMany({
          where: { id: l.id, stock: { gte: l.quantity } },
          data: { stock: { decrement: l.quantity } },
        })
        if (hit.count === 0) throw new StockGone(p.name)
        const after = await tx.product.findUnique({ where: { id: l.id }, select: { stock: true } })
        await tx.inventoryLog.create({
          data: { productId: l.id, type: 'SALE', quantity: -l.quantity, stockAfter: after?.stock ?? 0, referenceId: created.id, note: 'POS sale' },
        })
      }
      return created
    })

    return Response.json({ orderId: order.id, subtotal, discount, total }, { status: 201 })
  } catch (e) {
    if (e instanceof StockGone) return Response.json({ error: `${e.message} sold out just now. Refresh and try again.` }, { status: 409 })
    return Response.json({ error: String(e) }, { status: 500 })
  }
}
