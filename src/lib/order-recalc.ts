// An order's totals after staff change its items (POST /api/admin/orders/[id]/items). No imports, so
// order-recalc.test.mjs loads it under plain node. All figures are integer paisa.
//
// What the customer was given at checkout is kept, in the order checkout applied it:
//   1. the coupon and the automatic discount, as fixed amounts, capped at the new subtotal (coupon first);
//   2. the gift card amount redeemed on the order, capped at what is left to pay (subtotal − discounts + delivery);
//   3. the store credit, capped at what is then left. Credit no longer needed goes back to the wallet.
// total = subtotal − discounts − gift card − credit + delivery, never below 0.

export const ORDER_CLOSED = 'This order is already delivered or cancelled.'

/** Statuses (OrderStatus) whose items are not changed any more. */
export const CLOSED_STATUSES: readonly string[] = ['DELIVERED', 'CANCELLED']

/** A delivered or cancelled order, or one whose payment was refunded, is closed to item edits. */
export function orderClosed(o: { status: string; paymentStatus?: string | null }): boolean {
  return CLOSED_STATUSES.includes(o.status) || o.paymentStatus === 'REFUNDED'
}

export interface RecalcInput {
  subtotalPaisa: number
  deliveryPaisa: number
  couponPaisa: number
  autoPaisa: number
  giftCardPaisa: number
  creditUsedPaisa: number
}

export interface RecalcResult {
  subtotalPaisa: number
  couponPaisa: number
  autoPaisa: number
  /** coupon + automatic discount kept. */
  discountPaisa: number
  giftCardPaisa: number
  /** Store credit still applied to the order. */
  creditPaisa: number
  /** Store credit to give back to the customer's wallet. */
  creditReturnedPaisa: number
  totalPaisa: number
}

const nonNeg = (x: number) => (Number.isFinite(x) && x > 0 ? Math.round(x) : 0)

export function recalcOrder(input: RecalcInput): RecalcResult {
  const subtotal = nonNeg(input.subtotalPaisa)
  const delivery = nonNeg(input.deliveryPaisa)
  const coupon = Math.min(nonNeg(input.couponPaisa), subtotal)
  const auto = Math.min(nonNeg(input.autoPaisa), subtotal - coupon)
  const discount = coupon + auto
  const afterDiscounts = subtotal - discount + delivery
  const giftCard = Math.min(nonNeg(input.giftCardPaisa), afterDiscounts)
  const afterGift = afterDiscounts - giftCard
  const creditUsed = nonNeg(input.creditUsedPaisa)
  const credit = Math.min(creditUsed, afterGift)
  const total = Math.max(0, afterGift - credit)
  return {
    subtotalPaisa: subtotal,
    couponPaisa: coupon,
    autoPaisa: auto,
    discountPaisa: discount,
    giftCardPaisa: giftCard,
    creditPaisa: credit,
    creditReturnedPaisa: creditUsed - credit,
    totalPaisa: total,
  }
}

export const ITEM_GONE = 'That item is no longer on the order.'
export const ITEM_QTY = 'Quantity must be a whole number of at least 1.'
export const ITEM_PRICE = 'Price must be more than 0.'

export type ItemEdit =
  | { action: 'remove'; itemId: string }
  /** pricePaisa only when staff explicitly set a new unit price; otherwise the stored price stays. */
  | { action: 'update'; itemId: string; quantity: number | null; pricePaisa: number | null }
  /** The unit price is the server's (the product's effective price); a client price is ignored. */
  | { action: 'add'; productId: string; quantity: number; image: string | null }

const wholeAtLeast1 = (q: unknown) => typeof q === 'number' && Number.isInteger(q) && q >= 1

/** The body of POST /api/admin/orders/[id]/items, checked. */
export function parseItemEdit(body: unknown): ItemEdit | { error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const id = (v: unknown) => (typeof v === 'string' && v ? v : null)
  if (b.action === 'remove') {
    const itemId = id(b.itemId)
    return itemId ? { action: 'remove', itemId } : { error: 'itemId required' }
  }
  if (b.action === 'update') {
    const itemId = id(b.itemId)
    if (!itemId) return { error: 'itemId required' }
    const hasQty = b.quantity !== undefined && b.quantity !== null
    const hasPrice = b.price !== undefined && b.price !== null
    if (!hasQty && !hasPrice) return { error: 'Send a quantity or a price' }
    if (hasQty && !wholeAtLeast1(b.quantity)) return { error: ITEM_QTY }
    let pricePaisa: number | null = null
    if (hasPrice) {
      if (typeof b.price !== 'number' || !Number.isFinite(b.price) || Math.round(b.price * 100) <= 0) return { error: ITEM_PRICE }
      pricePaisa = Math.round(b.price * 100)
    }
    return { action: 'update', itemId, quantity: hasQty ? (b.quantity as number) : null, pricePaisa }
  }
  if (b.action === 'add') {
    const productId = id(b.productId)
    if (!productId) return { error: 'productId required' }
    if (!wholeAtLeast1(b.quantity)) return { error: ITEM_QTY }
    return { action: 'add', productId, quantity: b.quantity as number, image: id(b.image) }
  }
  return { error: 'Invalid action' }
}
