import { NextRequest } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/catalog/scope'
import { isPlatformProduct, SELLER_PRODUCT_NOT_SOLD_HERE } from '@/lib/catalog/shop-state'
import { TILL_BLOCKED } from '@/lib/catalog/blacklist'
import { settleOrderCount } from '@/lib/catalog/shop-day'
import { HOUSE_ORDER, vendorOrderRefusal } from '@/lib/vendor-orders/house'
import { adjustCreditTx } from '@/lib/store-credit'
import { ORDER_CLOSED, orderClosed, recalcOrder } from '@/lib/order-recalc'

type Ctx = { params: Promise<{ id: string }> }
type Tx = Prisma.TransactionClient

const paisa = (x: number | null | undefined) => Math.round((x ?? 0) * 100)
const rupees = (p: number) => p / 100

/** A refusal raised inside the transaction, so everything it wrote is rolled back. */
class Refused extends Error {
  constructor(public body: { error: string }, public status: number) { super(body.error) }
}

// After the items change, the order's money follows (src/lib/order-recalc.ts): the coupon and automatic
// discount stay as fixed amounts capped at the new subtotal, the gift card amount stays, and store credit
// stays up to what is left to pay. Credit no longer used goes back to the customer's wallet with a REFUND
// ledger row, in the same transaction, and the order's storeCreditUsed drops by the same amount, so a later
// edit cannot return it twice.
async function recalcTotals(tx: Tx, orderId: string) {
  const order = await tx.order.findUnique({
    where: { id: orderId, ...HOUSE_ORDER },
    select: { userId: true, deliveryCharge: true, couponDiscount: true, autoDiscount: true, storeCreditUsed: true },
  })
  if (!order) throw new Refused({ error: 'Order not found' }, 404)
  const items = await tx.orderItem.findMany({ where: { orderId, order: HOUSE_ORDER }, select: { price: true, quantity: true } })
  const gift = await tx.giftCardRedemption.aggregate({ where: { orderId }, _sum: { amount: true } })

  const r = recalcOrder({
    subtotalPaisa:   items.reduce((s, i) => s + paisa(i.price) * i.quantity, 0),
    deliveryPaisa:   paisa(order.deliveryCharge),
    couponPaisa:     paisa(order.couponDiscount),
    autoPaisa:       paisa(order.autoDiscount),
    giftCardPaisa:   paisa(gift._sum.amount),
    creditUsedPaisa: paisa(order.storeCreditUsed),
  })

  if (r.creditReturnedPaisa > 0) {
    // Credit can only go back to a customer's wallet; an order with credit and no customer is left alone.
    if (!order.userId) throw new Refused({ error: 'This order used store credit but has no customer account to return it to.' }, 409)
    await adjustCreditTx(tx, {
      userId:  order.userId,
      amount:  rupees(r.creditReturnedPaisa),
      type:    'REFUND',
      reason:  `Order ${orderId.slice(0, 8).toUpperCase()} items changed`,
      orderId,
    })
  }

  // A column that was empty stays empty; one that held a discount keeps what is still applied.
  const kept = (before: number | null, now: number) => (before == null ? null : rupees(now))
  const subtotal = rupees(r.subtotalPaisa)
  const total = rupees(r.totalPaisa)
  await tx.order.update({
    where: { id: orderId, ...HOUSE_ORDER },
    data: {
      subtotal, total,
      couponDiscount:  kept(order.couponDiscount, r.couponPaisa),
      autoDiscount:    kept(order.autoDiscount, r.autoPaisa),
      storeCreditUsed: kept(order.storeCreditUsed, r.creditPaisa),
    },
  })
  return {
    subtotal, total,
    discountKept:   rupees(r.discountPaisa),
    creditReturned: rupees(r.creditReturnedPaisa),
  }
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

    if (action !== 'remove' && action !== 'update' && action !== 'add') {
      return Response.json({ error: 'Invalid action' }, { status: 400 })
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
    }

    const totals = await prisma.$transaction(async tx => {
      // Edits of one order run one at a time: the row is locked until this transaction ends, so the
      // status read here holds and store credit is never returned twice by two edits at once.
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} AND shop_id IS NULL FOR UPDATE`
      const order = await tx.order.findUnique({ where: { id, ...HOUSE_ORDER }, select: { status: true, paymentStatus: true } })
      if (!order) throw new Refused({ error: 'Order not found' }, 404)
      if (orderClosed(order)) throw new Refused({ error: ORDER_CLOSED }, 409)

      if (action === 'remove') {
        await tx.orderItem.delete({ where: { id: itemId, order: HOUSE_ORDER } })
      } else if (action === 'update') {
        if (quantity <= 0) {
          await tx.orderItem.delete({ where: { id: itemId, order: HOUSE_ORDER } })
        } else {
          await tx.orderItem.update({ where: { id: itemId, order: HOUSE_ORDER }, data: { quantity } })
        }
      } else {
        // If item for this product already exists, increment qty
        const existing = await tx.orderItem.findFirst({ where: { orderId: id, productId, order: HOUSE_ORDER } })
        if (existing) {
          await tx.orderItem.update({ where: { id: existing.id, order: HOUSE_ORDER }, data: { quantity: existing.quantity + quantity } })
        } else {
          // any-order: the order was refused above when it has a shop
          await tx.orderItem.create({ data: { orderId: id, productId, name, price, quantity, image: image ?? null } })
        }
      }
      return recalcTotals(tx, id)
    })
    await settleOrderCount(id)
    return Response.json({ ok: true, ...totals })
  } catch (e) {
    if (e instanceof Refused) return Response.json(e.body, { status: e.status })
    return Response.json({ error: String(e) }, { status: 500 })
  }
}
