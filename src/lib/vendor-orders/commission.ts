// Commission rates and the commission of a vendor order. Import-free: the tests run it directly.
// Rates are whole basis points (500 = 5%). Amounts are integer paisa. The delivery charge carries no
// commission: the base is the items only.

export const BPS_MAX = 5000

const RATE_ERROR = 'Enter a rate between 0 and 50 percent' as const

/**
 * A rate typed as a percent ("5", 5.5) as basis points. At most one decimal place is accepted, so
 * 5.55 is refused: the form works in tenths of a percent, and a typing slip is not silently rounded.
 */
export function parseBps(raw: unknown): { bps: number } | { error: typeof RATE_ERROR } {
  let text: string
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { error: RATE_ERROR }
    text = String(raw)
  } else if (typeof raw === 'string') {
    text = raw.trim()
  } else {
    return { error: RATE_ERROR }
  }
  if (!/^\d+(\.\d)?$/.test(text)) return { error: RATE_ERROR }
  const [whole, tenth = '0'] = text.split('.')
  const bps = Number(whole) * 100 + Number(tenth) * 10
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > BPS_MAX) return { error: RATE_ERROR }
  return { bps }
}

export interface Rates { defaultBps: number; vendorBps: number | null; categoryBps: Record<string, number> }

/** The vendor's own rate replaces everything; else the category's; else the default. 0 is a rate. */
export function rateFor(categoryId: string | null, rates: Rates): number {
  if (rates.vendorBps != null) return rates.vendorBps
  if (categoryId != null && Object.prototype.hasOwnProperty.call(rates.categoryBps, categoryId)) {
    const c = rates.categoryBps[categoryId]
    if (typeof c === 'number') return c
  }
  return rates.defaultBps
}

/** round(amount × rate ÷ 10000), halves up. The one float multiplication on paisa, rounded at once. */
export function lineCommission(amountPaisa: number, bps: number): number {
  return Math.round(amountPaisa * bps / 10000)
}

export interface CommissionDetail { productId: string; categoryId: string | null; bps: number; basePaisa: number; commissionPaisa: number }

export function orderCommission(
  lines: { productId: string; categoryId: string | null; price: number; quantity: number }[],
  rates: Rates,
): { basePaisa: number; commissionPaisa: number; detail: CommissionDetail[] } {
  const detail: CommissionDetail[] = []
  let basePaisa = 0
  let commissionPaisa = 0
  for (const line of lines) {
    if (!Number.isFinite(line.price) || line.price < 0) throw new Error(`not a price: ${line.price}`)
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) throw new Error(`not a quantity: ${line.quantity}`)
    const bps = rateFor(line.categoryId, rates)
    const base = Math.round(line.price * 100) * line.quantity
    const commission = lineCommission(base, bps)
    detail.push({ productId: line.productId, categoryId: line.categoryId, bps, basePaisa: base, commissionPaisa: commission })
    basePaisa += base
    commissionPaisa += commission
  }
  return { basePaisa, commissionPaisa, detail }
}
