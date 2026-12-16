import { NextRequest } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/catalog/scope'
import { isPlatformProduct, SELLER_PRODUCT_NOT_SOLD_HERE } from '@/lib/catalog/shop-state'
import { TILL_BLOCKED } from '@/lib/catalog/blacklist'
import { settleOrderCount } from '@/lib/catalog/shop-day'
import { HOUSE_ORDER, vendorOrderRefusal } from '@/lib/vendor-orders/house'
import { adjustCreditTx } from '@/lib/store-credit'
import { effectiveUnitPrice } from '@/lib/sale-status'
import { bookedWith, codToCollect } from '@/lib/delivery/booking-rules'
import type { ProviderKey } from '@/lib/delivery/types'
import { ITEM_GONE, ORDER_CLOSED, orderClosed, parseItemEdit, recalcOrder } from '@/lib/order-recalc'

type Ctx = { params: Promise<{ id: string }> }
type Tx = Prisma.TransactionClient

const PROVIDERS: ProviderKey[] = ['PATHAO', 'PICKNDROP', 'HELLOSERVICE']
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
// edit cannot return it twice. A PARTIAL_COD order's codAmount follows the new total (as a charge change
// does, booking-rules chargeFields). When a parcel is already booked, the answer says so with the cash
// to collect before and after, because the courier still holds the old figure.
async function recalcTotals(tx: Tx, orderId: string) {
  const order = await tx.order.findUnique({
    where: { id: orderId, ...HOUSE_ORDER },
    select: {
      userId: true, total: true, deliveryCharge: true, couponDiscount: true, autoDiscount: true, storeCreditUsed: true,
      paymentMethod: true, advancePaid: true, codAmount: true, shippingProvider: true, shippingOption: true,
    },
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
  const codBefore = codToCollect(order, order.total)
  const codAfter = codToCollect(order, total)
  await tx.order.update({
    where: { id: orderId, ...HOUSE_ORDER },
    data: {
      subtotal, total,
      couponDiscount:  kept(order.couponDiscount, r.couponPaisa),
      autoDiscount:    kept(order.autoDiscount, r.autoPaisa),
      storeCreditUsed: kept(order.storeCreditUsed, r.creditPaisa),
      ...(order.paymentMethod === 'PARTIAL_COD' ? { codAmount: codAfter } : {}),
    },
  })
  return {
    subtotal, total,
    discountKept:   rupees(r.discountPaisa),
    creditReturned: rupees(r.creditReturnedPaisa),
    courierBooked:  PROVIDERS.some(k => bookedWith(k, order)),
    codBefore, codAfter,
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
    const edit = parseItemEdit(await req.json().catch(() => null))
    if ('error' in edit) return Response.json({ error: edit.error }, { status: 400 })

    // An added line is priced by the server: the product's effective price now (the storefront's sale
    // rule, as the till uses), whatever price the client sent.
    let added: { name: string; pricePaisa: number; image: string | null } | null = null
    if (edit.action === 'add') {
      const p = await prisma.product.findUnique({
        where: { id: edit.productId },
        select: {
          name: true, images: true, shopId: true, blockedAt: true, isActive: true,
          price: true, salePrice: true, salePriceStartsAt: true, salePriceExpiresAt: true,
        },
      })
      if (!p) return Response.json({ error: 'That product no longer exists.' }, { status: 400 })
      // Staff add the platform's own products to an order, never a seller's.
      if (!isPlatformProduct(await getShopScope(), p.shopId)) {
        return Response.json({ error: SELLER_PRODUCT_NOT_SOLD_HERE }, { status: 400 })
      }
      // A product the admin has blacklisted cannot be added (a product check, not a shop check).
      if (p.blockedAt) return Response.json({ error: TILL_BLOCKED }, { status: 409 })
      if (!p.isActive) return Response.json({ error: `${p.name} is a draft and not on sale.` }, { status: 409 })
      const pricePaisa = Math.round(effectiveUnitPrice(p) * 100)
      if (pricePaisa <= 0) return Response.json({ error: `${p.name} has no price.` }, { status: 409 })
      added = { name: p.name, pricePaisa, image: edit.image ?? p.images[0] ?? null }
    }

    const totals = await prisma.$transaction(async tx => {
      // Edits of one order run one at a time: the row is locked until this transaction ends, so the
      // status read here holds and store credit is never returned twice by two edits at once.
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} AND shop_id IS NULL FOR UPDATE`
      const order = await tx.order.findUnique({ where: { id, ...HOUSE_ORDER }, select: { status: true, paymentStatus: true } })
      if (!order) throw new Refused({ error: 'Order not found' }, 404)
      if (orderClosed(order)) throw new Refused({ error: ORDER_CLOSED }, 409)

      // A line is always one of this order's lines; one already gone (a retried remove) is a 409.
      if (edit.action === 'remove') {
        const gone = await tx.orderItem.deleteMany({ where: { id: edit.itemId, orderId: id, order: HOUSE_ORDER } })
        if (gone.count === 0) throw new Refused({ error: ITEM_GONE }, 409)
      } else if (edit.action === 'update') {
        const data: { quantity?: number; price?: number } = {}
        if (edit.quantity != null) data.quantity = edit.quantity
        // The stored price stays unless staff set a new one.
        if (edit.pricePaisa != null) data.price = rupees(edit.pricePaisa)
        const hit = await tx.orderItem.updateMany({ where: { id: edit.itemId, orderId: id, order: HOUSE_ORDER }, data })
        if (hit.count === 0) throw new Refused({ error: ITEM_GONE }, 409)
      } else {
        // The product already on the order: its line grows and keeps the price it was sold at.
        const existing = await tx.orderItem.findFirst({ where: { productId: edit.productId, orderId: id, order: HOUSE_ORDER } })
        if (existing) {
          await tx.orderItem.update({ where: { id: existing.id, order: HOUSE_ORDER }, data: { quantity: existing.quantity + edit.quantity } })
        } else {
          // any-order: the order was refused above when it has a shop
          await tx.orderItem.create({
            data: { orderId: id, productId: edit.productId, name: added!.name, price: rupees(added!.pricePaisa), quantity: edit.quantity, image: added!.image },
          })
        }
      }
      return recalcTotals(tx, id)
    }, { timeout: 15_000 })
    await settleOrderCount(id)
    return Response.json({ ok: true, ...totals })
  } catch (e) {
    if (e instanceof Refused) return Response.json(e.body, { status: e.status })
    return Response.json({ error: String(e) }, { status: 500 })
  }
}
