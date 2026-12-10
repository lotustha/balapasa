// Auto-discount rules — pure, prisma-free so both server routes and client
// components (cart, checkout) can share one source of truth and never drift.
// The DB-backed loader (getRules) lives in api/discount-rules/route.ts.

export interface DiscountRule {
  id:           string
  type:         'DELIVERY_SUBSIDY' | 'ORDER_DISCOUNT' | 'BUY_X_GET_Y'
  minOrder:     number
  deliveryCredit?: number   // for DELIVERY_SUBSIDY — NPR off delivery
  percent?:     number      // for ORDER_DISCOUNT — % off subtotal
  maxDiscount?: number      // for ORDER_DISCOUNT — cap in NPR
  isActive:     boolean
  label:        string
  buyQty?:      number      // for BUY_X_GET_Y — units to buy …
  getQty?:      number      // … and units free with them (the cheapest of each group)
  productIds?:  string[]    // for BUY_X_GET_Y — the products it covers (required)
}

/** Given a subtotal, compute auto-discounts from active rules.
 *  Returns { deliverySubsidy, orderDiscount } both in NPR. */
export function computeAutoDiscounts(rules: DiscountRule[], subtotal: number) {
  const active = rules.filter(r => r.isActive && subtotal >= r.minOrder)

  // Delivery subsidy: pick the highest-tier matching rule
  const subsidyRule = active
    .filter(r => r.type === 'DELIVERY_SUBSIDY')
    .sort((a, b) => b.minOrder - a.minOrder)[0]
  const deliverySubsidy = subsidyRule?.deliveryCredit ?? 0

  // Order discount: apply all matching ORDER_DISCOUNT rules, capped individually
  let orderDiscount = 0
  for (const r of active.filter(r => r.type === 'ORDER_DISCOUNT')) {
    const raw = r.percent ? Math.round((subtotal * r.percent) / 100) : 0
    orderDiscount += r.maxDiscount ? Math.min(raw, r.maxDiscount) : raw
  }

  return { deliverySubsidy, orderDiscount }
}

export interface BogoLine { id: string; price: number; quantity: number }

/**
 * Buy X get Y: for each active rule, every full group of buyQty + getQty of its products' units
 * makes getQty units free, the cheapest ones in the cart. A unit counts
 * for one rule only (rules in their saved order). Returns the NPR off, in whole rupees.
 */
export function computeBogoDiscount(rules: DiscountRule[], lines: BogoLine[]): number {
  // Units left per cart line (a product's variants are separate lines with their own prices).
  const left = lines.map(l => Math.max(0, Math.floor(l.quantity)))
  let off = 0
  for (const r of rules) {
    if (r.type !== 'BUY_X_GET_Y' || !r.isActive) continue
    const buy = r.buyQty ?? 0, get = r.getQty ?? 0
    if (!Number.isInteger(buy) || !Number.isInteger(get) || buy < 1 || get < 1) continue
    const ids = new Set(r.productIds ?? [])
    if (ids.size === 0) continue
    const units: { line: number; price: number }[] = []
    lines.forEach((l, line) => { if (ids.has(l.id)) for (let i = 0; i < left[line]; i++) units.push({ line, price: l.price }) })
    // Every full group of buyQty + getQty earns getQty free units, and the free ones are the
    // cheapest in the cart (the shop never gives away its dearest item to make a group).
    units.sort((a, b) => a.price - b.price)
    const groups = Math.floor(units.length / (buy + get))
    const free = groups * get
    for (const u of units.slice(0, free)) off += u.price
    // The whole groups are used up: the free units and the dearest paid ones with them.
    for (const u of [...units.slice(0, free), ...units.slice(units.length - groups * buy)]) left[u.line] -= 1
  }
  return Math.round(off)
}
