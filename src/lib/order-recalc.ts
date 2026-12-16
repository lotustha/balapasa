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
